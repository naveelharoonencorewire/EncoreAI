import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const dana = scopeFromToken('dana');

// a classifier that writes the pronoun into the account slot, as the fake does for "their sales"
class PronounInTheSlot extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return /\btheir\b/i.test(req.text) ? { ...c, entities: { ...c.entities, customerName: 'their' } } : c;
  }
}

describe('a pronoun in the account slot', () => {
  it('answers for the account in play, not for a company called Their', async () => {
    const p = pipeline({ llm: new PronounInTheSlot() });
    const session = randomUUID();
    await p.run(session, dana, 'Brief me on Williams Collective', 't1');
    const r = await p.run(session, dana, 'How are their sales trending?', 't2');
    expect(r.answer?.written ?? '').not.toMatch(/\bTheir isn't one of your accounts/);
    expect(r.answer?.written ?? '').not.toContain('Open with a short profile');
    expect(r.answer?.written ?? '').toContain('Williams Collective');
  });

  it('keeps the account in play for the next question', async () => {
    const p = pipeline({ llm: new PronounInTheSlot() });
    const session = randomUUID();
    await p.run(session, dana, 'Brief me on Williams Collective', 't1');
    await p.run(session, dana, 'How are their sales trending?', 't2');
    const r = await p.run(session, dana, 'What should I lead with on my next call?', 't3');
    expect(r.outcome).not.toBe('clarify');
  });
});
