import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { asksWhatWasSold } from '../src/pipeline/words';
import { pipeline } from './support/pipeline';

// what was sold to an account asks for the things, and the annual totals and a count of groups do not say what they were

// the live model reads the question as revenue facts, which is what the words have to overturn
class ReadsAsRevenue extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return /\b(?:sell|sold|bought|buy)\b/i.test(req.text) ? { ...c, intent: 'revenue_facts' } : c;
  }
}

describe('what was sold to an account', () => {
  it('reads what was sold or bought, and leaves how much alone', () => {
    for (const asked of [
      'What did I sell to Shelton Enterprises this year?',
      'what have they bought',
      'What has Williams Collective bought this year?',
      'what did we sell them last year',
    ])
      expect(asksWhatWasSold(asked), asked).toBe(true);
    for (const asked of [
      'How much did I sell to Shelton Enterprises this year?',
      'what are their sales',
      'what did they say about pricing',
    ])
      expect(asksWhatWasSold(asked), asked).toBe(false);
  });

  it('answers with their groups and the sales in each rather than the totals', async () => {
    const p = pipeline({ classifierLlm: new ReadsAsRevenue() });
    const r = await p.run('sold', scopeFromToken('dana'), 'What did I sell to Williams Collective this year?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    expect(r.tool).toBe('GetProductGroupPerformance');
  });

  it('keeps how much they bought on the totals', async () => {
    const p = pipeline({ classifierLlm: new ReadsAsRevenue() });
    const r = await p.run('much', scopeFromToken('dana'), 'How much did Williams Collective buy this year?', 'c1');
    expect(r.tool).toBe('GetRevenueSummary');
  });
});
