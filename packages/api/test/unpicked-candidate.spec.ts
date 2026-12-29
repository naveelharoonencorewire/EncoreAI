import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { choseCandidate } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const OFFERED = ['Williams Collective (Contractor)', 'Singleton Company (Contractor)'];

// the live model can take the first name offered for a reply naming neither
class TakesTheFirst extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'customer_briefing',
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: 'Williams Collective (Contractor)' },
    };
  }
}

function asked(): { p: PipelineService; store: ConversationStateStore } {
  const llm = new TakesTheFirst();
  const store = new ConversationStateStore();
  const p = pipeline({ llm, state: store });
  return { p, store };
}

function withQuestionOpen(store: ConversationStateStore, session: string): void {
  const state = store.getOrCreate(session, scopeFromToken('dana'));
  state.pendingClarification = {
    question: 'Which one?',
    expecting: 'customer',
    candidates: OFFERED,
    originalText: 'what do i need to know',
  };
  state.clarifyStreak = 1;
}

describe('a reply naming none of the accounts offered does not pick one', () => {
  it('asks again rather than briefing the first account offered', async () => {
    // asked which power solutions, "tell me the bad ones" must not get a briefing on POWER SOLUTIONS LLC
    const { p, store } = asked();
    withQuestionOpen(store, 'u1');
    const r = await p.run('u1', scopeFromToken('dana'), 'tell me the bad ones', 'c1');
    expect(r.resolvedCustId ?? null).toBeNull();
    expect(r.outcome).toBe('clarify');
  });

  it('takes the one the reply does name', async () => {
    const { p, store } = asked();
    withQuestionOpen(store, 'u2');
    const r = await p.run('u2', scopeFromToken('dana'), 'the Williams one', 'c1');
    expect(r.resolvedCustId).toBe(1);
  });

  it('tells a pick from a reply that only shares the words every option has', () => {
    const both = ['POWER SOLUTIONS LLC (CONTRACTOR)', 'POWER SOLUTIONS PREF (CONTRACTOR)'];
    expect(choseCandidate('tell me the bad ones', both[0], both)).toBe(false);
    expect(choseCandidate('power solutions', both[0], both)).toBe(false);
    expect(choseCandidate('the LLC', both[0], both)).toBe(true);
    expect(choseCandidate('pref', both[1], both)).toBe(true);
    expect(choseCandidate('the first one', both[0], both)).toBe(true);
    expect(choseCandidate('the second', both[1], both)).toBe(true);
    expect(choseCandidate('the second', both[0], both)).toBe(false);
  });
});
