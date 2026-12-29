import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { optionName } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { NearAccountsInput } from '../src/llm/llm.provider';
import { nearAccountsFrom } from '../src/resolution/near-accounts';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a compare of two accounts that stops to ask about one name keeps the other, whether the rep answers the question or asks again with "their"

const scope = scopeFromToken('dana');
const TYPED = 'Williams Collected Group';
const COMPARE = `compare the last 6 months sales of ${TYPED} and Hollis Partners`;

// the model names the first account it reads, and fills "their" with the one it last saw named whole, as it does live
class Reads extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const customerName = req.text === COMPARE ? TYPED : /\btheir\b/i.test(req.text) ? 'Hollis Partners' : c.entities.customerName;
    return {
      ...c,
      intent: 'period_sales',
      periodWindow: 'last_6_months',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      entities: { ...c.entities, customerName },
    } as Classification;
  }
  async nearAccounts(input: NearAccountsInput): Promise<string[]> {
    return nearAccountsFrom(JSON.stringify({ names: ['Williams Collective'] }), input.names);
  }
}

async function askedAbout(session: string) {
  const p = pipeline({ llm: new Reads() });
  const first = await p.run(session, scope, COMPARE, 'd1');
  return { p, first };
}

describe('a two-account compare that stops to ask about one name', () => {
  it('asks about the name it could not find', async () => {
    const { first } = await askedAbout(randomUUID());
    expect(first.outcome).toBe('clarify');
    expect(first.clarificationOptions.map(optionName)[0]).toBe('Williams Collective');
  });

  it('answers both accounts once the name is confirmed', async () => {
    const session = randomUUID();
    const { p } = await askedAbout(session);
    const r = await p.run(session, scope, 'yes', 'd2');
    expect(r.outcome).toBe('answered');
    const written = r.answer?.written ?? '';
    expect(written).toMatch(/Williams Collective/);
    expect(written).toMatch(/Hollis Partners/);
  });

  it('asks the same question again when "compare their sales" comes before an answer', async () => {
    const session = randomUUID();
    const { p, first } = await askedAbout(session);
    const r = await p.run(session, scope, 'can you compare their sales', 'd2');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(first.clarificationQuestion);
    const after = await p.run(session, scope, 'yes', 'd3');
    expect(after.answer?.written ?? '').toMatch(/Williams Collective/);
    expect(after.answer?.written ?? '').toMatch(/Hollis Partners/);
  });

  it('still answers "their sales" alone about the account in play, with nothing asked', async () => {
    const p = pipeline({ llm: new Reads() });
    const session = randomUUID();
    await p.run(session, scope, 'what were the last 6 months sales of hollis partners', 'e1');
    const r = await p.run(session, scope, 'can you compare their sales', 'e2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(/Hollis Partners/);
  });
});
