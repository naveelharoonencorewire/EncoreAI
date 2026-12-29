import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, ResearchFinding } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import type { ResearchProvider, ResearchResult } from '../src/research/research.provider';
import { pipeline } from './support/pipeline';

// the trade half of a research question runs alongside the search, since one after the other the two web searches took over a minute

const ASK =
  'What is an Allen-Bradley 140M-C2E-B40, what application is it used in, and what four adjacent items should a sales rep ask about?';
const order: string[] = [];

const FINDING: ResearchFinding = {
  claim: 'The 3PT breaker is rated 65 kA at 480 volts',
  tier: 'manufacturer',
  sourceName: 'Square D product data',
  url: 'https://www.se.com/datasheet',
  publishedAt: '2026-06-01T00:00:00.000Z',
  fetchedAt: new Date().toISOString(),
};

class SlowSearch implements ResearchProvider {
  async look(): Promise<ResearchResult> {
    order.push('search started');
    await new Promise((r) => setTimeout(r, 50));
    order.push('search finished');
    return { findings: [FINDING], message: null };
  }

  async explain(): Promise<null> {
    return null;
  }
}

class WithATradeHalf extends FakeLlmProvider {
  trades = 0;
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'research',
      researchSubject: 'Allen-Bradley 140M-C2E-B40',
      researchNeeds: 'technical',
      alsoAsked: [{ intent: 'industry_knowledge' }],
    } as Classification;
  }
  override async industry(question: string): Promise<{ spoken: string; written: string }> {
    this.trades += 1;
    order.push('trade started');
    return super.industry(question);
  }
}

describe('a research question with a trade half', () => {
  it('starts the trade half before the search finishes, and asks it once', async () => {
    const llm = new WithATradeHalf();
    const p = pipeline({ llm, research: new SlowSearch() });
    const r = await p.run(randomUUID(), scopeFromToken('dana'), ASK, 'c1');
    expect(r.intent).toBe('research');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('How it is used and sold');
    expect(llm.trades).toBe(1);
    expect(order.indexOf('trade started')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('trade started')).toBeLessThan(order.indexOf('search finished'));
  });
});
