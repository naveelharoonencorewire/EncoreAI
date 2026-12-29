import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, ClassificationEntities, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput } from '../src/llm/llm.provider';
import { ACCOUNT_SALES_READING, ITEM_OR_INVOICE_READING } from '../src/classification/reply-reading';
import type { ReplyReading, ReplyReadingInput } from '../src/classification/reply-reading';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// an item total is taken with its item: one named is totalled whatever the intent, and none named is the account's own sales

type Asked = Partial<ClassificationEntities> & { itemTotal?: boolean; intent: IntentName; tool: string };

// readings the model has given live for these questions
const READINGS: Record<string, Asked> = {
  'How much copper wire have I sold them': { intent: 'item_facts', tool: 'GetCustomerItems', itemQuery: 'copper wire', itemTotal: true },
  'How much have I sold them': { intent: 'order_history', tool: 'GetInvoiceOrSkuHistory', itemTotal: true },
  'How much have I sold Williams Collective?': {
    intent: 'order_history',
    tool: 'GetInvoiceOrSkuHistory',
    itemQuery: 'Williams Collective',
    itemTotal: true,
  },
  'How much have I sold Williams Collective then?': {
    intent: 'order_history',
    tool: 'GetInvoiceOrSkuHistory',
    customerName: 'Williams Collective',
    itemQuery: 'Williams Collective',
    itemTotal: true,
  },
  'What are their top copper wire items': { intent: 'item_facts', tool: 'GetCustomerItems', itemQuery: 'copper wire', itemTotal: false },
  // order history naming no item or invoice, which the words alone can't tell from a question about their invoices
  'How much have I sold Williams Collective in total?': {
    intent: 'order_history',
    tool: 'GetInvoiceOrSkuHistory',
    customerName: 'Williams Collective',
  },
  'show me their invoices': { intent: 'order_history', tool: 'GetInvoiceOrSkuHistory' },
};

class Reads extends FakeLlmProvider {
  override async classify(input: ClassifyInput): Promise<Classification> {
    const found = READINGS[input.text];
    if (!found) return super.classify(input);
    const { intent, tool, ...asked } = found;
    return {
      intent,
      confidence: 0.9,
      candidateIntents: [intent],
      recommendedTool: tool,
      entities: {
        customerName: null,
        productName: null,
        period: null,
        region: null,
        itemCode: null,
        invoiceNumber: null,
        itemQuery: null,
        latestInvoice: false,
        itemTotal: false,
        ...asked,
      },
      missingRequiredFields: [],
      requiresClarification: false,
      clarificationQuestion: null,
    } as unknown as Classification;
  }
}

const priya = scopeFromToken('priya');
const ACCOUNT_TOTAL = '$323,081';

async function ask(said: string) {
  const run = pipeline({ llm: new Reads(), state: new ConversationStateStore() });
  const session = randomUUID();
  await run.run(session, priya, 'What are Williams Collective sales?', 'c0');
  return run.run(session, priya, said, 'c1');
}

const shown = (r: { answer: { written: string; spoken: string } | null; clarificationQuestion: string | null }): string =>
  `${r.answer?.written ?? ''}\n${r.answer?.spoken ?? ''}\n${r.clarificationQuestion ?? ''}`;

describe('the item total flag read with the item it names', () => {
  it('totals a named item flagged as a total even when the model chose the top items', async () => {
    const r = await ask('How much copper wire have I sold them');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
    expect(shown(r)).toContain('$10,042');
    expect(shown(r)).not.toContain(ACCOUNT_TOTAL);
  });

  it('answers the account sales when the total names no item, and never asks which item', async () => {
    const r = await ask('How much have I sold them');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(r.clarificationQuestion).toBeNull();
  });

  it('answers the account sales when the item slot holds the account name itself', async () => {
    const run = pipeline({ llm: new Reads(), state: new ConversationStateStore() });
    const r = await run.run(randomUUID(), priya, 'How much have I sold Williams Collective?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    expect(shown(r)).toContain(ACCOUNT_TOTAL);
  });

  it('answers the account sales when the account name sits in both the account and the item slot', async () => {
    const run = pipeline({ llm: new Reads(), state: new ConversationStateStore() });
    const r = await run.run(randomUUID(), priya, 'How much have I sold Williams Collective then?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(shown(r)).toContain(ACCOUNT_TOTAL);
  });

  it('leaves a top items question that is not a total as the top items', async () => {
    const r = await ask('What are their top copper wire items');
    expect(r.tool).toBe('GetCustomerItems');
  });
});

describe('order history naming no item or invoice', () => {
  // the small model picks between the two readings, as it would between options offered
  class ReadsAs extends Reads {
    constructor(private readonly as: Record<string, string>) {
      super();
    }
    override async replyReading(input: ReplyReadingInput): Promise<ReplyReading> {
      const option = this.as[input.reply] ?? null;
      return { option: option && input.options.includes(option) ? option : null, asksPeriod: false };
    }
  }
  const said = {
    'How much have I sold Williams Collective in total?': ACCOUNT_SALES_READING,
    'show me their invoices': ITEM_OR_INVOICE_READING,
  };

  it('answers the account sales when the small model reads it as what they bought in total', async () => {
    const run = pipeline({ llm: new ReadsAs(said), state: new ConversationStateStore() });
    const r = await run.run(randomUUID(), priya, 'How much have I sold Williams Collective in total?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(shown(r)).toContain(ACCOUNT_TOTAL);
  });

  it('still asks which item or invoice when the small model reads it as their invoices', async () => {
    const run = pipeline({ llm: new ReadsAs(said), state: new ConversationStateStore() });
    const session = randomUUID();
    await run.run(session, priya, 'What are Williams Collective sales?', 'c0');
    const r = await run.run(session, priya, 'show me their invoices', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Which item or invoice would you like?');
  });

  it('still asks which item or invoice with no reading', async () => {
    const run = pipeline({ llm: new ReadsAs({}), state: new ConversationStateStore() });
    const r = await run.run(randomUUID(), priya, 'How much have I sold Williams Collective in total?', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Which item or invoice would you like?');
  });
});
