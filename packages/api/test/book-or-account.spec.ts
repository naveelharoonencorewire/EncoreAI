import { describe, it, expect } from 'vitest';
import { scopedToBook } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { pipeline } from './support/pipeline';

// once one account is discussed, asking where sales are down stays on that account and does not go book wide, all the more when the sentence names it

async function after(first: string, then: string, session: string): Promise<{ tool: string | null; written: string }> {
  const p = pipeline();
  await p.run(session, scopeFromToken('dana'), first, 'corr');
  const r = await p.run(session, scopeFromToken('dana'), then, 'corr');
  return { tool: r.tool ?? null, written: r.answer?.written ?? '' };
}

describe('which words decide whether a question is about the book', () => {
  it('reads a decline question as the book only when the words name it', () => {
    expect(scopedToBook('which of my accounts are falling the most', 'declines')).toBe(true);
    expect(scopedToBook('where are my customers dropping', 'declines')).toBe(true);
    expect(scopedToBook('where is my book falling', 'declines')).toBe(true);
    expect(scopedToBook('where are my sales down', 'declines')).toBe(false);
    expect(scopedToBook('where am I losing business', 'declines')).toBe(false);
  });

  // a rep reaches these by naming their accounts, so they were never ambiguous and must not start being treated as though they were
  it('leaves the views that name the book alone', () => {
    for (const view of ['assignments', 'type_mix', 'group_leaders', 'group_items'] as const) {
      expect(scopedToBook('anything at all', view)).toBe(true);
    }
  });
});

describe('an account stays in play until the rep changes it', () => {
  it('answers about the account that was just discussed', async () => {
    const r = await after('Tell me about Williams Collective', 'Where are my sales down?', 'c1');
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.written).toContain('Williams Collective');
  });

  // with the name in the sentence there is no reason at all to go book wide
  it('answers about the account when the sentence names it', async () => {
    const r = await after('Tell me about Williams Collective', 'Where are my sales down with Williams Collective?', 'c2');
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.written).toContain('Williams Collective');
  });

  it('still answers across the book when the rep asks about their accounts', async () => {
    const r = await after('Tell me about Williams Collective', 'Which of my accounts are falling the most?', 'c3');
    expect(r.tool).toBe('GetPortfolio');
  });

  it('answers across the book when no account is in play', async () => {
    const r = await pipeline().run('c4', scopeFromToken('dana'), 'Where are my sales down?', 'corr');
    expect(r.tool).toBe('GetPortfolio');
  });

  // naming the account in the title is the declaration, so a rep can see which scope answered without having to ask
  it('names the account it chose', async () => {
    const r = await after('Tell me about Williams Collective', 'Where are my sales down?', 'c5');
    expect(r.written.split('\n')[0]).toContain('Williams Collective');
  });
});

// the live model reads "where am I losing business?" as one account's revenue on some runs and as the declines view on others
class ReadsLosingAsRevenue extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return /losing/i.test(req.text) ? { ...c, intent: 'revenue_facts', portfolioView: undefined } : c;
  }
}

describe('where am I losing business', () => {
  it('answers the account in play by its groups, however the model reads it', async () => {
    const p = pipeline({ llm: new ReadsLosingAsRevenue() });
    await p.run('l1', scopeFromToken('dana'), 'Tell me about Williams Collective', 'corr');
    const r = await p.run('l1', scopeFromToken('dana'), 'Where am I losing business?', 'corr');
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.answer?.written.split('\n')[0]).toContain('Williams Collective');
  });

  it('answers across the book with no account in play, however the model reads it', async () => {
    const r = await pipeline({ llm: new ReadsLosingAsRevenue() }).run('l2', scopeFromToken('dana'), 'Where am I losing business?', 'corr');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.intent).toBe('portfolio');
  });

  it('answers across the book when the words name the accounts', async () => {
    const p = pipeline({ llm: new ReadsLosingAsRevenue() });
    await p.run('l3', scopeFromToken('dana'), 'Tell me about Williams Collective', 'corr');
    const r = await p.run('l3', scopeFromToken('dana'), 'Which accounts am I losing business with? Where am I losing it?', 'corr');
    expect(r.tool).toBe('GetPortfolio');
  });
});
