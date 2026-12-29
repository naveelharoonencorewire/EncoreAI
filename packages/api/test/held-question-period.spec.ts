import { describe, it, expect } from 'vitest';
import type { Classification, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a period asked before the account was named is read from the question resumed, and the answer lets the held question go

const scope = scopeFromToken('dana');

function readsSalesAs(intent: IntentName): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      if (!/sales/i.test(req.text)) return c;
      return { ...c, intent, requiresClarification: false, missingRequiredFields: [], clarificationQuestion: null } as Classification;
    }
  })();
}

async function askThenName(asked: string, reply: string, intent: IntentName = 'period_sales') {
  const store = new ConversationStateStore();
  const p = pipeline({ classifierLlm: readsSalesAs(intent), state: store });
  const first = await p.run('h1', scope, asked, 'c1');
  const r = await p.run('h1', scope, reply, 'c2');
  return { first, r, state: store.getOrCreate('h1', scope) };
}

describe('a period asked before the account is named', () => {
  it('answers the year asked for, not the last month, and lets the question go', async () => {
    const { first, r, state } = await askThenName('What were my sales over the last year?', 'Williams Collective');
    expect(first.outcome).toBe('clarify');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(r.answer?.written).toContain('Annual sales');
    expect(r.answer?.written).not.toContain('the last month');
    expect(state.pendingClarification).toBeNull();
    expect(state.clarifyStreak).toBe(0);
  });

  it('says a span their figures cannot reach rather than answering another, and lets the question go', async () => {
    const { r, state } = await askThenName('What were my sales over the last 60 months?', 'Williams Collective');
    expect(r.outcome).toBe('not_found');
    expect(r.answer?.written).toContain("so I can't do 60");
    expect(state.pendingClarification).toBeNull();
    expect(state.clarifyStreak).toBe(0);
  });

  it('lets the question go when the reply itself carries the span refused', async () => {
    const { r, state } = await askThenName('What were my sales over the last 60 months?', 'Williams Collective, over the last 60 months');
    expect(r.outcome).toBe('not_found');
    expect(state.pendingClarification).toBeNull();
    expect(state.clarifyStreak).toBe(0);
  });

  it('counts a year named off the monthly columns when the annual summary was the reading', async () => {
    const { r } = await askThenName('What were my sales in 2025 so far?', 'Williams Collective', 'revenue_facts');
    expect(r.tool).toBe('GetPeriodSales');
  });
});
