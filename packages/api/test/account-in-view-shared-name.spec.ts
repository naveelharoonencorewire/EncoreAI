import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// with an account in play the classifier can read another account typed in the question as an item of the one in play

const SHARED = 'Hatzel And Buehler';
const IN_PLAY = 'Singleton Company';

class TwoOfOneName extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) =>
      c.custId === 1 || c.custId === 165 ? { ...c, name: SHARED, customerType: 'Contractor', aliases: [] } : c,
    );
  }
}

// "how much have I sold X?" read as an item total of the account in play, written with a full stop its name lacks, with X in the item slot
class ReadsTheNameAsAnItem extends FakeLlmProvider {
  constructor(private readonly inPlay: string) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const said = /how much (?:have I sold|did I sell) (.+?)\??$/i.exec(req.text)?.[1];
    if (!said) return c;
    return {
      ...c,
      intent: 'order_history',
      recommendedTool: 'GetInvoiceOrSkuHistory',
      requiresClarification: false,
      clarificationQuestion: null,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: `${this.inPlay}.`, itemQuery: said, itemCode: null, itemTotal: true },
    } as Classification;
  }
}

const scope = scopeFromToken('dana');

async function talk(data: MockDataProvider = new TwoOfOneName(), name = IN_PLAY) {
  const p = pipeline({ llm: new ReadsTheNameAsAnItem(name), state: new ConversationStateStore(), data });
  const [inPlay] = (await data.listCustomers(scope.custIds)).filter((c) => c.name === name);
  const session = randomUUID();
  p.putInPlay(session, scope, inPlay);
  return { p, session };
}

describe('another account typed while one is in play', () => {
  it('asks which, when two accounts share the name typed', async () => {
    const { p, session } = await talk();
    const r = await p.run(session, scope, `how much have I sold ${SHARED}?`, 'n1');
    expect(r.outcome).toBe('clarify');
    const asked = JSON.stringify(r);
    expect(asked).toContain('209245-03');
    expect(asked).toContain('311807-01');
    expect(asked).not.toContain(IN_PLAY);
  });

  it('answers the account typed, when one account has the name', async () => {
    const { p, session } = await talk(new MockDataProvider());
    const r = await p.run(session, scope, 'how much have I sold Hollis Partners?', 'n2');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(JSON.stringify(r)).toContain('Hollis Partners');
  });

  it('keeps an item that names no account as the item of the account in play', async () => {
    const { p, session } = await talk(new MockDataProvider(), 'Williams Collective');
    const r = await p.run(session, scope, 'how much have I sold copper wire?', 'n3');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
  });
});

// the live misreading this guards: the typed name dropped and the question read as the yearly sales of the account in play
class DropsTheName extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (!/how much have I sold/i.test(req.text)) return c;
    const inPlay = req.state?.activeCustomer?.name ?? null;
    return {
      ...c,
      intent: 'revenue_facts',
      recommendedTool: 'GetRevenueSummary',
      requiresClarification: !inPlay,
      clarificationQuestion: inPlay ? null : 'Which customer?',
      missingRequiredFields: inPlay ? [] : ['customerName'],
      entities: { ...c.entities, customerName: inPlay ? `${inPlay}.` : SHARED, itemQuery: null, itemCode: null, itemTotal: false },
    } as Classification;
  }
}

describe('the account open in the list, with the words read first', () => {
  async function chip(text: string) {
    const data = new TwoOfOneName();
    const p = pipeline({ llm: new DropsTheName(), state: new ConversationStateStore(), data });
    const [open] = (await data.listCustomers(scope.custIds)).filter((c) => c.name === IN_PLAY);
    const session = randomUUID();
    await p.putInViewInPlay(session, scope, open, text);
    return p.run(session, scope, text, randomUUID());
  }

  it('is left out when the words hold another account name, so a name two accounts share asks which', async () => {
    const r = await chip(`how much have I sold ${SHARED.toLowerCase()}?`);
    expect(r.outcome).toBe('clarify');
    expect(JSON.stringify(r)).not.toContain(IN_PLAY);
  });

  it('is the account asked about when the words name no other account', async () => {
    const r = await chip('how much have I sold them?');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe(IN_PLAY);
  });

  it('is kept when the words name the account in view itself', async () => {
    const r = await chip(`how much have I sold ${IN_PLAY}?`);
    expect(r.resolvedCustomerName).toBe(IN_PLAY);
  });
});
