import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, ClassificationEntities, CustomerRef, IntentName } from '@nudge/shared';
import { TRADE_FORM_MARKER } from '@nudge/shared';
import type { CustomerRecord } from '../src/data/data-provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput } from '../src/llm/llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchProvider } from '../src/research/research.provider';
import type { PipelineResult } from '../src/pipeline/pipeline-result';
import { pipeline } from './support/pipeline';

// an item asked of no account waits for the account, which a typed name, a name with its number or a pick from the list then answers

const NAMES: Record<number, string> = { 1: 'CONTRACTOR/ELECTRIC  02997500', 165: 'CONTRACTOR/ELECTRIC  04418200' };

class NumberedNames extends MockDataProvider {
  override async listCustomers(custIds: number[]): Promise<CustomerRecord[]> {
    const all = await super.listCustomers(custIds);
    return all.map((c) => (NAMES[c.custId] ? { ...c, name: NAMES[c.custId], aliases: [] } : c));
  }
  override async searchCustomers(custIds: number[], query: string, offset: number, limit: number) {
    const page = await super.searchCustomers(custIds, query, offset, limit);
    return { ...page, customers: page.customers.map((c) => (NAMES[c.custId] ? { ...c, name: NAMES[c.custId], aliases: [] } : c)) };
  }
}

type Reading = Partial<ClassificationEntities> & { intent?: IntentName; itemTotal?: boolean };

// the readings the classifier brief asks for, which the offline fake does not make
class Reads extends FakeLlmProvider {
  constructor(private readonly readings: Record<string, Reading>) {
    super();
  }
  override async classify(input: ClassifyInput): Promise<Classification> {
    const r = this.readings[input.text];
    if (!r) return super.classify(input);
    const { intent = 'order_history', ...entities } = r;
    return {
      intent,
      confidence: 0.9,
      candidateIntents: [intent],
      recommendedTool: intent === 'order_history' ? 'GetInvoiceOrSkuHistory' : null,
      entities: {
        customerName: null,
        productName: null,
        period: null,
        region: null,
        itemCode: null,
        invoiceNumber: null,
        itemQuery: null,
        latestInvoice: false,
        itemTotal: intent === 'order_history',
        ...entities,
      },
      missingRequiredFields: [],
      requiresClarification: intent === 'clarification_required',
      clarificationQuestion: null,
    } as unknown as Classification;
  }
}

const priya = scopeFromToken('priya');
const ASKED = 'how much THHN12BLK have I sold?';
const PICKED = NAMES[1];
// account 1's total of THHN12BLK in the fixtures
const THHN12BLK_TOTAL = '$1,805';

type Step = { text: string; reading: Reading; pick?: number };

async function talk(...steps: Step[]): Promise<{ results: PipelineResult[]; searched: string[] }> {
  const readings = Object.fromEntries(steps.map((s) => [s.text, s.reading]));
  const llm = new Reads(readings);
  const none = new NoResearchProvider();
  const searched: string[] = [];
  const tradeSearch: ResearchProvider = {
    look: (req) => none.look(req),
    explain: async ({ question }) => {
      searched.push(question);
      const said = await llm.industry(question);
      return { text: `${said.spoken}\n${TRADE_FORM_MARKER}\n${said.written}`, sources: [] };
    },
  };
  const data = new NumberedNames();
  const run = pipeline({ llm, data, tradeSearch, state: new ConversationStateStore() });
  const session = randomUUID();
  const results: PipelineResult[] = [];
  for (const step of steps) {
    const selected: CustomerRef[] = step.pick
      ? (await data.listCustomers([step.pick])).map((c) => ({ custId: c.custId, name: c.name, customerType: c.customerType }))
      : [];
    results.push(await run.run(session, priya, step.text, randomUUID(), undefined, undefined, selected));
  }
  return { results, searched };
}

const shown = (r: PipelineResult): string => `${r.answer?.written ?? ''}\n${r.answer?.spoken ?? ''}\n${r.clarificationQuestion ?? ''}`;

const askedWithNoAccount: Step = { text: ASKED, reading: { itemCode: 'THHN12BLK' } };

describe('an item asked with no account named', () => {
  it('asks which customer for an item code, and searches nothing', async () => {
    const { results, searched } = await talk(askedWithNoAccount);
    expect(results[0].outcome).toBe('clarify');
    expect(results[0].clarificationQuestion).toBe('Which customer would you like?');
    expect(searched).toEqual([]);
  });

  it('asks which customer when the code is written with a hyphen the words drop', async () => {
    const { results, searched } = await talk({ text: 'how much THHN-12BLK have I sold?', reading: { itemCode: 'THHN-12BLK' } });
    expect(results[0].outcome).toBe('clarify');
    expect(searched).toEqual([]);
  });

  it('asks which customer for a kind of product written in capitals', async () => {
    const { results, searched } = await talk({ text: 'How much Copper Wire have I sold?', reading: { itemQuery: 'copper wire' } });
    expect(results[0].outcome).toBe('clarify');
    expect(results[0].clarificationQuestion).toBe('Which customer would you like?');
    expect(searched).toEqual([]);
  });
});

describe('the account given after the question asks which', () => {
  const expectTheItemTotal = (r: PipelineResult) => {
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
    expect(r.resolvedCustId).toBe(1);
    expect(shown(r)).toContain('THHN12BLK');
    expect(shown(r)).toContain(THHN12BLK_TOTAL);
  };

  it('answers the item for a typed name with its number, read with no customer', async () => {
    const { results, searched } = await talk(askedWithNoAccount, { text: 'for CONTRACTOR/ELECTRIC 02997500', reading: {} });
    expectTheItemTotal(results[1]);
    expect(searched).toEqual([]);
  });

  it('answers the item for a typed name whose number the classifier took as the item code', async () => {
    const { results, searched } = await talk(askedWithNoAccount, {
      text: 'for CONTRACTOR/ELECTRIC 02997500',
      reading: { customerName: 'CONTRACTOR/ELECTRIC 02997500', itemCode: '02997500' },
    });
    expectTheItemTotal(results[1]);
    expect(shown(results[1])).not.toContain('matching 02997500');
    expect(searched).toEqual([]);
  });

  it('answers the item for the whole name typed as the account holds it', async () => {
    const { results, searched } = await talk(askedWithNoAccount, { text: PICKED, reading: {} });
    expectTheItemTotal(results[1]);
    expect(searched).toEqual([]);
  });

  it('answers the item for an account picked from the list, read with no customer', async () => {
    const { results, searched } = await talk(askedWithNoAccount, { text: PICKED, reading: {}, pick: 1 });
    expectTheItemTotal(results[1]);
    expect(searched).toEqual([]);
  });

  it('answers the item for an account picked from the list whose number was read as the item code', async () => {
    const { results, searched } = await talk(askedWithNoAccount, {
      text: PICKED,
      reading: { customerName: PICKED, itemCode: '02997500' },
      pick: 1,
    });
    expectTheItemTotal(results[1]);
    expect(shown(results[1])).not.toContain('matching 02997500');
    expect(searched).toEqual([]);
  });

  it('offers the accounts a name shared by several starts, and sends none of it to the web', async () => {
    const { results, searched } = await talk(
      askedWithNoAccount,
      { text: 'for CONTRACTOR/ELECTRIC', reading: {} },
      { text: 'CONTRACTOR/ELECTRIC  02997500 (Government)', reading: {} },
    );
    expect(results[1].outcome).toBe('clarify');
    expect(results[1].answer).toBeNull();
    expect(results[1].clarificationOptions.join(' | ')).toContain(NAMES[1]);
    expect(results[1].clarificationOptions.join(' | ')).toContain(NAMES[165]);
    expectTheItemTotal(results[2]);
    expect(searched).toEqual([]);
  });
});

describe('an account named with its number', () => {
  it('never reads the number in the picked account name as the item asked about', async () => {
    const { results, searched } = await talk({ text: PICKED, reading: { customerName: PICKED, itemCode: '02997500' }, pick: 1 });
    expect(results[0].resolvedCustId).toBe(1);
    expect(results[0].outcome).not.toBe('not_found');
    expect(shown(results[0])).not.toContain('matching 02997500');
    expect(searched).toEqual([]);
  });

  it('still answers an item asked in the same words as the pick', async () => {
    const text = `${PICKED} how much THHN12BLK have I sold them?`;
    const { results } = await talk({ text, reading: { customerName: PICKED, itemCode: 'THHN12BLK' }, pick: 1 });
    expect(results[0].outcome).toBe('answered');
    expect(shown(results[0])).toContain(THHN12BLK_TOTAL);
  });

  it('sends a name several accounts share to no web search when no question is held', async () => {
    const { results, searched } = await talk({
      text: 'How much THHN12BLK have I sold to CONTRACTOR/ELECTRIC?',
      reading: { itemCode: 'THHN12BLK' },
    });
    expect(results[0].outcome).toBe('clarify');
    expect(results[0].clarificationOptions.join(' | ')).toContain(NAMES[165]);
    expect(searched).toEqual([]);
  });
});

describe('a company that is none of their accounts', () => {
  it('is still answered from the trade when a sales question names it', async () => {
    const { results, searched } = await talk({ text: 'how much have I sold to Zebra Dynamics?', reading: {} });
    expect(results[0].outcome).toBe('answered');
    expect(results[0].resolvedCustId).toBeNull();
    expect(searched).toHaveLength(1);
  });

  it('is still answered from the trade when an item is asked of it', async () => {
    const { results, searched } = await talk({
      text: 'how much THHN12BLK have I sold to Zebra Dynamics?',
      reading: { itemCode: 'THHN12BLK' },
    });
    expect(results[0].outcome).toBe('answered');
    expect(results[0].resolvedCustId).toBeNull();
    expect(searched).toHaveLength(1);
  });
});
