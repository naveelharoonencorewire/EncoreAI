import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { kindOfProductAsked } from '@nudge/shared';
import type { Classification, SubjectInput, SubjectReading } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a kind of product asked about with an account in play, "tell me about lighting control products", reads both ways like a named one

const ACCOUNT = 'Williams Collective';
const scope = scopeFromToken('dana');

// the reader names nothing for the trade, as it reads live
const READINGS: Record<string, SubjectReading> = {
  'tell me about lighting control products': { about: 'trade', name: null },
  'What are the questions to ask if I want to sell Lighting Control?': { about: 'trade', name: null },
  "What's the price of copper right now?": { about: 'trade', name: null },
  'what is happening in the data center market': { about: 'trade', name: null },
};

class ReadsATrade extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (!(req.text in READINGS)) return c;
    return {
      ...c,
      intent: 'industry_knowledge',
      requiresClarification: false,
      alsoAsked: [],
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }

  async subjectReading(input: SubjectInput): Promise<SubjectReading | null> {
    return READINGS[input.question] ?? { about: 'earlier', name: input.accountInPlay };
  }
}

function typed() {
  const states = new ConversationStateStore();
  return { p: pipeline({ llm: new ReadsATrade(), state: states }), states };
}

async function withTheAccount(p: ReturnType<typeof pipeline>, session: string): Promise<void> {
  const r = await p.run(session, scope, `How is ${ACCOUNT} doing?`, randomUUID());
  expect(r.resolvedCustomerName).toBe(ACCOUNT);
}

describe('a kind of product read as the trade', () => {
  it('is a product line when every word of it is one and the question says it', () => {
    expect(kindOfProductAsked('lighting control products', 'tell me about lighting control products')).toBe('lighting control');
    expect(kindOfProductAsked('Lighting Control', 'What are the questions to ask if I want to sell Lighting Control?')).toBe(
      'lighting control',
    );
    expect(kindOfProductAsked('drives', 'I want to sell more drives what do you recommend')).toBe('drives');
  });

  it('is not one for a price, a market or a word the question never said', () => {
    expect(kindOfProductAsked('copper price', "What's the price of copper right now?")).toBeNull();
    expect(kindOfProductAsked('tariffs', 'what are tariffs doing to prices')).toBeNull();
    expect(kindOfProductAsked('lighting control', 'tell me about the trade')).toBeNull();
  });

  it('is the product line words the question ends on when the reader names nothing', () => {
    expect(kindOfProductAsked(null, 'tell me about lighting control products')).toBe('lighting control');
    expect(kindOfProductAsked(null, 'What are the questions to ask if I want to sell Lighting Control?')).toBe('lighting control');
    expect(kindOfProductAsked(null, 'Give me manufacturers who sell lighting control products?')).toBe('lighting control');
    expect(kindOfProductAsked(null, "What's the price of copper right now?")).toBeNull();
    expect(kindOfProductAsked(null, 'what is happening in the data center market')).toBeNull();
    expect(kindOfProductAsked(null, 'tell me about their products')).toBeNull();
    expect(kindOfProductAsked(null, 'tell me about Sola HD products')).toBeNull();
  });
});

describe('a kind of product asked about with an account in play, typed', () => {
  it('asks which, naming the kind of product', async () => {
    const { p, states } = typed();
    await withTheAccount(p, 'k1');
    const r = await p.run('k1', scope, 'tell me about lighting control products', randomUUID());
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(`Do you mean lighting control for ${ACCOUNT}, or in general?`);
    expect(r.clarificationOptions).toEqual([`For ${ACCOUNT}`, 'In general']);
    expect(states.getOrCreate('k1', scope).pendingClarification?.expecting).toBe('qualifier');
  });

  it('asks of a selling question too', async () => {
    const { p } = typed();
    await withTheAccount(p, 'k2');
    const r = await p.run('k2', scope, 'What are the questions to ask if I want to sell Lighting Control?', randomUUID());
    expect(r.clarificationQuestion).toBe(`Do you mean lighting control for ${ACCOUNT}, or in general?`);
  });

  it('answers from the trade once in general is picked, and from the account once the account is', async () => {
    const general = typed();
    await withTheAccount(general.p, 'k3');
    await general.p.run('k3', scope, 'tell me about lighting control products', randomUUID());
    const g = await general.p.run('k3', scope, 'In general', randomUUID());
    expect(g.outcome).not.toBe('clarify');
    expect(g.intent).toBe('industry_knowledge');
    expect(g.resolvedCustomerName ?? null).toBeNull();

    const account = typed();
    await withTheAccount(account.p, 'k4');
    await account.p.run('k4', scope, 'tell me about lighting control products', randomUUID());
    const a = await account.p.run('k4', scope, `For ${ACCOUNT}`, randomUUID());
    expect(a.outcome).not.toBe('clarify');
    expect(a.intent).toBe('recommendation');
    expect(a.resolvedCustomerName).toBe(ACCOUNT);
  });

  it('never asks of a price or a market with an account in play', async () => {
    const { p } = typed();
    await withTheAccount(p, 'k5');
    const r = await p.run('k5', scope, "What's the price of copper right now?", randomUUID());
    expect(r.outcome).not.toBe('clarify');
    await withTheAccount(p, 'k6');
    const m = await p.run('k6', scope, 'what is happening in the data center market', randomUUID());
    expect(m.outcome).not.toBe('clarify');
  });
});
