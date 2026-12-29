import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { itemsInWords } from '../src/answer/speakable';
import { pipeline } from './support/pipeline';

// two item lists answered together hand voice the spoken names of both, so the second list's codes are never read out

class TopAndLapsed extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'item_facts',
      itemView: 'top',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [{ intent: 'item_facts', itemView: 'lapsed' }],
      entities: { customerName: 'Williams Collective', productName: null, period: null, region: null },
    } as Classification;
  }
}

const scope = scopeFromToken('dana');

describe('two item lists in one answer', () => {
  it('says the items of both lists by name and never by code', async () => {
    const store = new ConversationStateStore();
    const session = 'two-lists';
    store.getOrCreate(session, scope).restoreTried = true;
    const r = await pipeline({ llm: new TopAndLapsed(), state: store }).run(
      session,
      scope,
      'What does Williams Collective buy most, and what have they stopped buying?',
      'c1',
    );
    const answer = r.answer!;
    const shown = (answer.spokenItems ?? []).map((i) => i.shown);
    const codes = [...answer.written.matchAll(/^- (.+?) - /gm)].map((m) => m[1]).filter((s) => /\d{4,}|[A-Z]{2,}-\d/.test(s));
    expect(codes.length).toBeGreaterThan(1);
    for (const code of codes) expect(shown).toContain(code);
    const said = answer.factualClaims.map((c) => itemsInWords(c, answer.spokenItems)).join('\n');
    for (const code of codes) expect(said).not.toContain(code);
  });
});
