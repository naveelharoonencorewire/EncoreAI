import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, ClassificationEntities, IntentName } from '@nudge/shared';
import { normaliseSpokenSalesQuestion } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput } from '../src/llm/llm.provider';
import { replyReadingFrom } from '../src/classification/reply-reading';
import type { ReplyReading, ReplyReadingInput } from '../src/classification/reply-reading';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// how much of one item, a run of codes or a kind of product they bought is a total for what was asked, never the account's total or its top items

type Asked = Partial<ClassificationEntities> & { itemTotal?: boolean; intent?: IntentName; clarificationQuestion?: string };

// the reading the classifier brief asks for, which the offline fake does not make
const READINGS: Record<string, Asked> = {
  'How much THHN12BLK have I sold them': { itemCode: 'THHN12BLK' },
  'How much THHN12BLK have I sold Williams Collective?': { itemCode: 'THHN12BLK', customerName: 'Williams Collective' },
  'How much thh have I sold them': { itemCode: 'thh' },
  'How much copper wire have I sold them': { itemQuery: 'copper wire' },
  'How much wire have I sold them': { itemQuery: 'wire' },
  'How much XYZ99 have I sold them': { itemCode: 'XYZ99' },
  'How much submarine cable have I sold them': { itemQuery: 'submarine cable' },
  'How much thhn have I sold them': { itemQuery: 'thhn' },
  'How much THHN12BLK have I sold them in the last 90 days': { itemCode: 'THHN12BLK' },
  'How much copper wire have I sold them in March': { itemQuery: 'copper wire' },
  // a pick from the categories offered says nothing of how much on its own
  'WIRE/COPPER': { itemQuery: 'WIRE/COPPER', itemTotal: false },
  'MISC WIRE/THHN': { itemQuery: 'MISC WIRE/THHN', itemTotal: false },
  'Item codes starting THHN': { itemQuery: 'THHN', itemTotal: false },
  // the 19:17 microphone test, as the real classifier read it
  "It's the same customer, but I'm looking for number twelve AWGTH NN wire over the last year across all colors": {
    itemQuery: 'number twelve AWGTH NN wire',
  },
  "I think it's number twelve AWGTHHN wire": { itemQuery: 'number twelve AWGTHHN wire' },
  'What about just number twelve THHN wire': { itemQuery: 'number twelve THHN wire' },
  // the 19:43 microphone test
  'What about t h n n wire': { itemQuery: 't h n n wire' },
  'What about EMT': { itemQuery: 'EMT' },
  // the 24 November test, where the classifier stopped marking the follow-ups as totals
  'What about THHN wire': { itemQuery: 'THHN wire' },
  'What about THHN wire at size twelve': { itemQuery: 'THHN wire at size twelve', itemTotal: false },
  'What about number twelve THHN wire': { itemQuery: 'number twelve THHN wire', itemTotal: false },
  'Okay, what about EMT': { itemQuery: 'EMT', itemTotal: false },
  "I think it's number twelve THHN wire": { itemQuery: 'number twelve THHN wire', itemTotal: false },
  'Show me the orders for THHN12GRN': { itemCode: 'THHN12GRN', itemTotal: false },
  // the 11:49 to 12:04 tests: the classifier handing on part of the item words, and orders or dates asked after a total
  'Hey Nudge, um ,customer 02886400. How much of the um, twelve gauge uh, THHN did they get this year': {
    customerName: '02886400',
    itemQuery: 'THHN',
  },
  // a code read beside fuller item words of its own
  'Hey Nudge, customer 02886400. What was the total of twelve gauge THHN this year': {
    customerName: '02886400',
    itemCode: 'THHN',
    itemQuery: 'twelve gauge THHN',
  },
  'Show me the orders for THHN twelve green': { itemQuery: 'THHN twelve green', itemTotal: true },
  'Can you show me those six orders': { itemTotal: true },
  'Can you show me those orders': { itemQuery: 'those orders', itemTotal: false },
  // read as no item of its own, so the small model's match to an option offered stands in for the words
  'Okay, when did they last buy that white one': { itemTotal: true },
  'Show me the orders for the green one': { itemQuery: 'green one', itemTotal: false },
  'When did they last buy the white': { itemQuery: 'white', itemTotal: false },
  'Okay, uh, when did they last buy the THHN 12 white': { itemQuery: 'THHN 12 white', itemTotal: true },
  'tell me again how much coper wire have I sold them?': { itemQuery: 'coper wire' },
  'All of these': { itemQuery: 'All of these', itemTotal: false },
  yes: { intent: 'clarification_required', itemTotal: false },
  'What period does that cover?': {
    intent: 'clarification_required',
    itemTotal: false,
    clarificationQuestion: 'Do you mean the last 12 months or the current year?',
  },
  'Is that current year sales or previous year sales?': {
    intent: 'clarification_required',
    itemTotal: false,
    clarificationQuestion: 'Do you mean current year sales or previous year sales?',
  },
  'All of them': { intent: 'clarification_required', itemTotal: false, clarificationQuestion: 'Which account do you mean?' },
  'The cheaper one': { intent: 'clarification_required', itemTotal: false, clarificationQuestion: 'Which account do you mean?' },
};

class ReadsHowMuch extends FakeLlmProvider {
  override async classify(input: ClassifyInput): Promise<Classification> {
    const found = READINGS[input.text];
    if (!found) return super.classify(input);
    const { intent = 'order_history', clarificationQuestion = null, ...asked } = found;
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
        itemTotal: true,
        ...asked,
      },
      missingRequiredFields: [],
      requiresClarification: intent === 'clarification_required',
      clarificationQuestion,
    } as unknown as Classification;
  }
}

const priya = scopeFromToken('priya');
// the account's own annual total, which a question about one item must never be answered with
const ACCOUNT_TOTAL = '$323,081';

// the small model's reading of a reply, recorded, and read as picking nothing for the replies listed
class ReadsReplies extends ReadsHowMuch {
  readonly handed: ReplyReadingInput[] = [];
  constructor(private readonly none: readonly string[] = []) {
    super();
  }
  override async replyReading(input: ReplyReadingInput): Promise<ReplyReading> {
    this.handed.push(input);
    return this.none.includes(input.reply) ? { option: null, asksPeriod: false } : super.replyReading(input);
  }
}

async function ask(...said: string[]) {
  return askWith(new ReadsHowMuch(), ...said);
}

async function askWith(llm: FakeLlmProvider, ...said: string[]) {
  const state = new ConversationStateStore();
  const run = pipeline({ llm, state });
  const session = randomUUID();
  await run.run(session, priya, 'What are Williams Collective sales?', 'c0');
  let last = await run.run(session, priya, said[0], 'c1');
  for (const next of said.slice(1)) last = await run.run(session, priya, next, 'c2');
  return last;
}

const shown = (r: { answer: { written: string; spoken: string } | null; clarificationQuestion: string | null }): string =>
  `${r.answer?.written ?? ''}\n${r.answer?.spoken ?? ''}\n${r.clarificationQuestion ?? ''}`;

// every figure the answer states has to be one the read served
const validated = (r: { spans: { stage: string; status: string }[] }): string | undefined =>
  r.spans.find((s) => s.stage === 'validate')?.status;

describe('how much of an item they bought', () => {
  it('totals one exact code, with its units and orders', async () => {
    const r = await ask('How much THHN12BLK have I sold them');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
    const said = shown(r);
    expect(said).toContain('THHN12BLK');
    expect(said).toContain('$1,805');
    expect(said).toContain('2,500 units');
    expect(said).toContain('6 orders');
    expect(said).toContain('last 12 months');
    expect(validated(r)).toBe('ok');
    expect(said).not.toContain(ACCOUNT_TOTAL);
  });

  it('totals the same code when the account is named in the question', async () => {
    const r = await ask('How much THHN12BLK have I sold Williams Collective?');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    expect(shown(r)).toContain('$1,805');
    expect(shown(r)).not.toContain(ACCOUNT_TOTAL);
  });

  it('totals every code starting with a partial code and says how many codes that covers', async () => {
    const r = await ask('How much thh have I sold them');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('$9,587');
    expect(said).toContain('6 item codes');
    expect(said).toContain('THH');
    // the largest code under the total is listed
    expect(said).toContain('THHN4');
    expect(validated(r)).toBe('ok');
    expect(said).not.toContain(ACCOUNT_TOTAL);
  });

  it('totals the category whose name holds every word asked, in any order', async () => {
    const r = await ask('How much copper wire have I sold them');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('WIRE/COPPER');
    expect(said).toContain('$10,042');
    expect(said).toContain('7 item codes');
    expect(validated(r)).toBe('ok');
    expect(said).not.toContain(ACCOUNT_TOTAL);
  });

  it('asks which category when the words match more than one', async () => {
    const r = await ask('How much wire have I sold them');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(expect.arrayContaining(['WIRE/COPPER', 'WIRE/ALUMINUM', 'MISC WIRE/THHN']));
    expect(shown(r)).not.toContain('$');
  });

  it('totals the category picked from the ones offered', async () => {
    const r = await ask('How much wire have I sold them', 'WIRE/COPPER');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
    expect(shown(r)).toContain('$10,042');
    expect(shown(r)).not.toContain(ACCOUNT_TOTAL);
  });

  it('asks which when one word names a category and starts item codes too, and gives no figure yet', async () => {
    const r = await ask('How much thhn have I sold them');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Which one - MISC WIRE/THHN or item codes starting THHN?');
    expect(r.clarificationOptions).toEqual(['MISC WIRE/THHN', 'Item codes starting THHN']);
    expect(shown(r)).not.toContain('$');
  });

  it('totals the codes starting with the word when those are picked', async () => {
    const r = await ask('How much thhn have I sold them', 'Item codes starting THHN');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('item codes starting THHN');
    expect(said).not.toContain('MISC WIRE/THHN');
    expect(validated(r)).toBe('ok');
  });

  it('totals the category when that is picked', async () => {
    const r = await ask('How much thhn have I sold them', 'MISC WIRE/THHN');
    expect(r.outcome).toBe('answered');
    // the one code filed under it, which a total of one code is named by
    expect(shown(r)).toContain('MW-1450');
    expect(shown(r)).toContain('$410');
    expect(shown(r)).not.toContain('item codes starting');
  });

  it('gives no units for a total over several codes, which may not share a unit, and keeps them for one code', async () => {
    const several = await ask('How much thh have I sold them');
    expect(several.answer?.written).not.toMatch(/^- Units:/m);
    expect(several.answer?.spoken).not.toContain('units');
    const one = await ask('How much THHN12BLK have I sold them');
    expect(one.answer?.written).toMatch(/^- Units: 2,500$/m);
  });

  it('totals a window named off the dated ledger and says the days, not the last 12 months', async () => {
    const r = await ask('How much THHN12BLK have I sold them in the last 90 days');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('THHN12BLK');
    expect(said).not.toContain('last 12 months');
    expect(said).not.toContain('$1,805');
    expect(said).toMatch(/over the last 90 days, \d+ \w+ \d{4} to \d+ \w+ \d{4}/);
    expect(validated(r)).toBe('ok');
  });

  it('totals a month named off the dated ledger for a category too', async () => {
    const r = await ask('How much copper wire have I sold them in March');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('WIRE/COPPER');
    expect(said).toMatch(/over March \d{4}/);
    expect(said).not.toContain('$10,042');
    expect(validated(r)).toBe('ok');
  });

  it('offers the category one letter off the words as a pick, and gives no figure for the guess', async () => {
    const r = await ask('tell me again how much coper wire have I sold them?');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Did you mean WIRE/COPPER?');
    expect(r.clarificationOptions).toEqual(['WIRE/COPPER']);
    expect(shown(r)).not.toContain('$');
  });

  it('totals the near category once it is picked, by its name or its number', async () => {
    for (const pick of ['WIRE/COPPER', 'option 1', 'yes']) {
      const r = await ask('tell me again how much coper wire have I sold them?', pick);
      expect(r.outcome).toBe('answered');
      expect(shown(r)).toContain('WIRE/COPPER');
      expect(shown(r)).toContain('$10,042');
      expect(validated(r)).toBe('ok');
    }
  });

  it('offers all of the categories as the last option when the words match several', async () => {
    const r = await ask('How much wire have I sold them');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(['WIRE/COPPER', 'WIRE/ALUMINUM', 'MISC WIRE/THHN', 'All of these']);
    expect(r.clarificationQuestion).toContain('all of these');
    expect(shown(r)).not.toContain('$');
  });

  it('totals every category offered when all of them are picked, by the label or its number', async () => {
    for (const pick of ['All of these', 'option 4']) {
      const r = await ask('How much wire have I sold them', pick);
      expect(r.outcome).toBe('answered');
      expect(r.tool).toBe('GetInvoiceOrSkuHistory');
      const said = shown(r);
      // 9,521.60 of copper, 980 of aluminum and 410 of the misc wire, each served by the read of its own category
      expect(said).toContain('$11,432');
      expect(said).toContain('9 item codes');
      expect(said).toContain('$10,042');
      expect(said).toContain('$980');
      expect(said).toContain('$410');
      expect(said).toContain('WIRE/ALUMINUM');
      expect(validated(r)).toBe('ok');
      expect(said).not.toContain(ACCOUNT_TOTAL);
    }
  });

  it('offers no all option beside item codes starting the word, which overlap the category', async () => {
    const r = await ask('How much thhn have I sold them');
    expect(r.clarificationOptions).not.toContain('All of these');
  });

  it('says what period the item total just given covers, with no figure', async () => {
    const r = await ask('How much copper wire have I sold them', 'What period does that cover?');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('WIRE/COPPER');
    expect(said).toContain('last 12 months');
    expect(said).toContain('June 2025');
    expect(said).not.toContain('Do you mean');
    expect(said).not.toContain('$');
  });

  it('says the days a windowed item total covered when asked what period it was', async () => {
    const r = await ask('How much copper wire have I sold them in March', 'What period does that cover?');
    expect(r.outcome).toBe('answered');
    expect(shown(r)).toMatch(/March \d{4}/);
    expect(shown(r)).not.toContain('last 12 months');
  });

  // the classifier reads a period asked straight after an item total as the account's own sales, and can name the account spaced its own way
  const readsTheDaysAs = (customerName: string | null, said = 'what about the last 90 days?'): ReadsReplies =>
    new (class extends ReadsReplies {
      override async classify(input: ClassifyInput): Promise<Classification> {
        const c = await super.classify(input);
        if (input.text !== said) return c;
        return {
          ...c,
          intent: 'period_sales',
          candidateIntents: ['period_sales'],
          recommendedTool: 'GetPeriodSales',
          requiresClarification: false,
          clarificationQuestion: null,
          entities: { ...c.entities, itemTotal: false, itemQuery: null, itemCode: null, period: null, customerName },
        };
      }
    })([said]);

  for (const [how, named] of [
    ['naming no account', null],
    ['naming the account in play spaced its own way', 'WILLIAMS  collective'],
  ] as const) {
    it(`totals the same category over the days asked after its total, read as the account's sales ${how}`, async () => {
      const r = await askWith(readsTheDaysAs(named), 'How much copper wire have I sold them', 'what about the last 90 days?');
      expect(r.outcome).toBe('answered');
      expect(r.tool).toBe('GetInvoiceOrSkuHistory');
      const said = shown(r);
      expect(said).toContain('WIRE/COPPER');
      expect(said).toMatch(/over the last 90 days, \d+ \w+ \d{4} to \d+ \w+ \d{4}/);
      expect(said).not.toContain('$10,042');
      expect(said).not.toContain(ACCOUNT_TOTAL);
      expect(said).not.toContain('Which item');
      expect(validated(r)).toBe('ok');
    });
  }

  it('totals the same code over a month asked after its total', async () => {
    const r = await askWith(readsTheDaysAs(null, 'and in March?'), 'How much THHN12BLK have I sold them', 'and in March?');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('THHN12BLK');
    expect(said).toMatch(/over March \d{4}/);
    expect(said).not.toContain('$1,805');
  });

  it('totals all the categories offered again over the days asked after their total', async () => {
    const r = await askWith(readsTheDaysAs(null), 'How much wire have I sold them', 'All of these', 'what about the last 90 days?');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
    expect(shown(r)).toMatch(/over the last 90 days/);
    expect(shown(r)).not.toContain('Which item');
  });

  it("answers the account's own sales over the days asked when no item total was just given", async () => {
    const r = await askWith(
      readsTheDaysAs(null),
      'How much THHN12BLK have I sold them',
      'How are they doing?',
      'what about the last 90 days?',
    );
    expect(r.tool).not.toBe('GetInvoiceOrSkuHistory');
    expect(shown(r)).not.toContain('THHN12BLK');
  });

  it('says plainly that nothing matches a code, and gives no account total', async () => {
    const r = await ask('How much XYZ99 have I sold them');
    expect(r.outcome).toBe('not_found');
    const said = shown(r);
    expect(said).toContain('XYZ99');
    expect(said).not.toContain(ACCOUNT_TOTAL);
    expect(said).not.toMatch(/\$\d/);
  });

  it('says plainly that nothing matches the words, and gives no account total', async () => {
    const r = await ask('How much submarine cable have I sold them');
    expect(r.outcome).toBe('not_found');
    const said = shown(r);
    expect(said).toContain('submarine cable');
    expect(said).not.toMatch(/\$\d/);
  });
});

// the turns a rep said to GPT Live, as recognition wrote them, sent the way the browser sends them: one thread, spoken
describe('spoken item totals and their follow-ups for an account named by number', () => {
  const YTD = ['2025-01-01', '2025-06-30'];
  const TWELVE = ['2024-07-01', '2025-06-30'];

  function spokenThread(llm: FakeLlmProvider = new ReadsHowMuch()) {
    const data = new MockDataProvider();
    const customers = data.listCustomers.bind(data);
    vi.spyOn(data, 'listCustomers').mockImplementation(async (ids) =>
      (await customers(ids)).map((c) => (c.custId === 1 ? { ...c, accountNumber: '02886400' } : c)),
    );
    const totals = vi.spyOn(data, 'getItemTotalsBetween');
    const run = pipeline({ data, llm });
    const session = randomUUID();
    const say = (text: string, liveOffer?: string) =>
      run.run(session, priya, text, randomUUID(), undefined, { live: true, heard: text, said: text, ...(liveOffer ? { liveOffer } : {}) });
    // the reads that found rows, since an exact-code read of the words is always tried first and finds none
    const totalled = async () => {
      const rows = await Promise.all(totals.mock.results.map((r) => r.value as ReturnType<typeof data.getItemTotalsBetween>));
      return totals.mock.calls.flatMap(([, match, value, from, to], i) => (rows[i].codes > 0 ? [[match, value, from, to]] : []));
    };
    return { say, totals, totalled, data };
  }

  it('totals the #12 THHN family this year when THHN was heard as THNN, then answers each follow-up on the same items', async () => {
    const { say, totalled } = spokenThread();
    const first = await say(
      'Hey Nudge, for customer 02886400, how much number twelve AWG THNN wire did they buy this year, all colors combined',
    );
    expect(first).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
    expect(shown(first)).toContain('THHN12');
    expect(shown(first)).toContain('1 January 2025 to 30 June 2025');
    expect(shown(first)).not.toContain('THHN10WHT');
    expect(validated(first)).toBe('ok');
    expect(await totalled()).toEqual([['prefix', 'THHN12', ...YTD]]);

    const codes = await say('What are those five item codes');
    expect(codes).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
    for (const code of ['THHN12BLK', 'THHN12WHT', 'THHN12RED', 'THHN12GRN']) expect(shown(codes)).toContain(code);
    expect(shown(codes)).toContain('1 January 2025 to 30 June 2025');

    const green = await say('How much of that was THHN green');
    expect(green).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
    expect(shown(green)).toContain('THHN12GRN');
    expect(shown(green)).toContain('1 January 2025 to 30 June 2025');
    expect(validated(green)).toBe('ok');

    const spelled = await say('No, I meant THHN 12 GNR');
    expect(shown(spelled)).toContain('THHN12GRN');

    const rolling = await say('And over the last twelve months?');
    expect(rolling).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
    expect(shown(rolling)).toContain('THHN12GRN');
    expect(shown(rolling)).toContain('1 July 2024 to 30 June 2025');

    const both = await say('How about both');
    expect(shown(both)).toContain('THHN12GRN');
    expect(shown(both)).toContain('1 July 2024 to 30 June 2025');
    expect(shown(both)).toContain('1 January 2025 to 30 June 2025');

    const difference = await say("What's the difference between this year and the last twelve months");
    expect(shown(difference)).toContain('THHN12GRN');
    expect(shown(difference)).toContain('1 January 2025 to 30 June 2025');
    expect(shown(difference)).toContain('1 July 2024 to 30 June 2025');

    // a confirmation naming no item, then the item again, then only a period, all stay on the green code
    const same = await say('The same item we just talked about, THHN 12 green');
    expect(shown(same)).toContain('THHN12GRN');
    const twelve = await say('And over the last twelve months?');
    expect(twelve).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
    expect(shown(twelve)).toContain('1 July 2024 to 30 June 2025');

    // repeated reads are served from the cache, so these are the distinct reads: the family, read again by code for the breakdown, then green over each period
    expect(await totalled()).toEqual([
      ['prefix', 'THHN12', ...YTD],
      ['prefix', 'THHN12', ...YTD],
      ['code', 'THHN12GRN', ...YTD],
      ['code', 'THHN12GRN', ...TWELVE],
    ]);
  });

  // the 18:34 microphone test: each code's own figures said out loud, never only the codes or the total again
  it.each([
    'Great, thanks. What were the other item codes and their prices',
    'And what were their prices',
    "Do you know why it doesn't list their individual amounts",
    'check those other four item codes for their individual amounts',
  ])('says each code with its sales and units for "%s"', async (asked) => {
    const { say } = spokenThread();
    await say('How much number 12 AWG THHN wire did customer 02886400 buy over the last year across all colors');
    const each = await say(asked);
    expect(each).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
    expect(each.answer?.spoken).toContain('code by code');
    expect(each.answer?.spoken).toContain('THHN12BLK $1,805 and 2,500 units');
    expect(each.answer?.spoken).toContain('THHN12GRN $521 and 700 units');
    expect(validated(each)).toBe('ok');
  });

  // the 17:48 microphone test, as recognition wrote it
  it('finds the green code spelled out letter by letter, names both periods, and says plainly when there is no chart', async () => {
    const { say } = spokenThread();
    await say('Nudge, for customer 02886400, how much number twelve AWG THHN wire did they buy this year, all colors combined');
    for (const spelled of ['Can you give me the sales for T H H N green', 'Sorry, I meant T H H N G R N', "It's T H H N one two G R N"]) {
      // as heard, and as the browser writes it before sending ("Sorry, I meant THHNGRN")
      expect(shown(await say(normaliseSpokenSalesQuestion(spelled)))).toContain('THHN12GRN');
      const r = await say(spelled);
      expect(r).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
      expect(shown(r)).toContain('THHN12GRN');
      expect(shown(r)).toContain('the year to date, 1 January 2025 to 30 June 2025');
    }
    const both = await say('The green one Can you show me both periods');
    expect(shown(both)).toContain('over the year to date, 1 January 2025 to 30 June 2025');
    expect(shown(both)).toContain('over the last 12 months, 1 July 2024 to 30 June 2025');
    // GPT Live offered a visual of its own accord; nothing can chart this answer
    const sure = await say('Sure', 'Want me to visualize those two periods?');
    expect(shown(sure)).toContain("A chart isn't available for this answer");
    expect(shown(sure)).not.toContain("I don't have anything matching");
    // GPT Live's own offer to break the total down, as in the 18:34 test, is answered with each code's figures
    const each = await say('Yes', 'Would you like me to check those other four item codes for their individual amounts?');
    expect(each.answer?.spoken).toContain('code by code');
    // and a yes to nothing known to have been offered is asked about, never looked up as a name
    const stray = await say('Yes');
    expect(stray.clarificationQuestion).toBe('What would you like me to look up?');
  });

  it.each([
    'Hey Nudge, can you tell me how much number 12 AWG THHN wire did customer 02886400 buy in 2025 across all colors',
    'Can you tell me how much number twelve AWG, THHN wire, did customer number 02886400 buy in 2025 across all colors',
    'Tell me how much number twelve AWG T HHN wire did customer 02886400 buy in 2025 across all colors',
    'For customer zero, two, eight, eight, six, four, zero, zero How much number twelve AWG THHN wire did they buy in 2025, all colors combined',
    // the 18:19 microphone test, as the browser sends it
    'For customer 0  2 8 8 6 4 0 0, how much number 12 AWG THHN wire did they buy all year, all colors combined',
  ])('totals the #12 THHN family over 2025 from "%s"', async (said) => {
    const { say, totalled } = spokenThread();
    const r = await say(normaliseSpokenSalesQuestion(said));
    expect(r).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
    expect(await totalled()).toEqual([['prefix', 'THHN12', '2025-01-01', '2025-06-30']]);
  });

  // the 19:17 microphone test, as recognition wrote it: AWG run into THHN, and a follow-up naming no period after "over the last year"
  it('finds THHN with AWG run into it, and keeps the period just answered rather than an older one', async () => {
    const { say, totalled } = spokenThread();
    const first = await say(
      'Hey Nudge, for customer 02886400, how much number twelve AWGTHHN wire did they buy this year all colors combined',
    );
    expect(first).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
    expect(shown(first)).toContain('THHN12');
    expect(await totalled()).toEqual([['prefix', 'THHN12', ...YTD]]);

    const year = await say("It's the same customer, but I'm looking for number twelve AWGTH NN wire over the last year across all colors");
    expect(year).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
    expect(shown(year)).toContain('THHN12');
    expect(shown(year)).not.toContain('1 January 2025 to 30 June 2025');

    for (const again of ["I think it's number twelve AWGTHHN wire", 'What about just number twelve THHN wire']) {
      const r = await say(again);
      expect(r).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
      expect(shown(r)).toContain('THHN12');
      expect(shown(r)).toBe(shown(year));
    }
  });

  // the 19:43 microphone test: AWG spelled out, then the type said again without the size after a miss
  it('finds THHN after a spelled-out AWG, and says the largest code without brackets for GPT Live to read out', async () => {
    const { say } = spokenThread();
    const r = await say(
      'Hey Nudge, for customer 02886400, how much number twelve a w g t h n n wire did they buy this year? All colors combined',
    );
    expect(r).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
    expect(shown(r)).toContain('item codes starting THHN12');
    expect(r.answer?.spoken).not.toMatch(/[()]/);
    expect(r.answer?.written).toMatch(/\(THHN12\w+\)/);
  });

  it('keeps the size of an item that matched nothing when the same type is said again without it, and only then', async () => {
    const { say, totalled } = spokenThread();
    const missed = await say('How much number twelve THNNQ wire did customer 02886400 buy this year');
    expect(missed.outcome).toBe('not_found');
    const again = await say('What about t h n n wire');
    expect(again).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
    expect(shown(again)).toContain('item codes starting THHN12');
    expect((await totalled()).at(-1)).toEqual(['prefix', 'THHN12', ...YTD]);

    const other = spokenThread();
    await other.say('How much number twelve THNNQ wire did customer 02886400 buy this year');
    const emt = await other.say('What about EMT');
    // another item asked after the miss is not given the missed item's size
    expect(emt.spans.some((s) => s.detail?.includes('its size'))).toBe(false);
    expect(again.spans.some((s) => s.detail?.includes('its size 12 was kept'))).toBe(true);
  });

  it('keeps the size for a misheard type said properly, and answers "what about" another item as a total over the same period', async () => {
    const { say, totalled } = spokenThread();
    expect((await say('For customer 02886400, how much number twelve THNNQ did they buy this year')).outcome).toBe('not_found');
    const fixed = await say('What about THHN wire');
    expect(shown(fixed)).toContain('item codes starting THHN12');
    expect((await totalled()).at(-1)).toEqual(['prefix', 'THHN12', ...YTD]);

    // read as no total by the classifier, but asked as one after a total
    const sized = await say('What about THHN wire at size twelve');
    expect(sized).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
    expect(shown(sized)).toContain('1 January 2025 to 30 June 2025');
    const again = await say('What about number twelve THHN wire');
    expect(shown(again)).toContain('item codes starting THHN12');
    expect((await totalled()).at(-1)).toEqual(['prefix', 'THHN12', ...YTD]);
    const emt = await say('Okay, what about EMT');
    expect(emt.outcome).toBe('not_found');
    expect(shown(emt)).toContain('1 January 2025 to 30 June 2025');
    expect(emt.spans.some((s) => s.detail?.includes('asks the item total just asked of another item'))).toBe(true);

    // a correction with no "what about" is the same ask too, and asking for orders is still the item's history
    const corrected = await say("I think it's number twelve THHN wire");
    expect(shown(corrected)).toContain('item codes starting THHN12');
    const orders = await say('Show me the orders for THHN12GRN');
    expect(orders.spans.some((s) => s.detail?.includes('asks the item total just asked'))).toBe(false);
  });

  it('takes the item words said after "how much" when the classifier hands on only part of them', async () => {
    const { say, totalled } = spokenThread();
    const r = await say('Hey Nudge, um ,customer 02886400. How much of the um, twelve gauge uh, THHN did they get this year');
    expect(r).toMatchObject({ outcome: 'answered', resolvedCustId: 1 });
    expect(shown(r)).toContain('item codes starting THHN12');
    expect((await totalled()).at(-1)).toEqual(['prefix', 'THHN12', ...YTD]);

    const other = spokenThread();
    const both = await other.say('Hey Nudge, customer 02886400. What was the total of twelve gauge THHN this year');
    expect(shown(both)).toContain('item codes starting THHN12');
    expect((await other.totalled()).at(-1)).toEqual(['prefix', 'THHN12', ...YTD]);
  });

  it('gives the orders behind an item, never its total, when orders or dates are asked after a total, even read as a total', async () => {
    const { say, data } = spokenThread();
    const history = vi.spyOn(data, 'getItemHistory');
    await say('For customer 02886400, how much number twelve THHN wire did they buy this year');
    for (const asked of ['Show me the orders for THHN twelve green', 'Can you show me those six orders']) {
      const r = await say(asked);
      expect(shown(r)).not.toContain('Sales over');
      expect(r.spans.some((s) => s.detail?.includes("asks for the item's orders or dates"))).toBe(true);
    }
    expect(history).toHaveBeenCalledWith(1, 'THHN12GRN', expect.any(Number));
    // read as words that name nothing of theirs, the orders asked for are the item just totalled, whose codes are offered
    const those = await say('Can you show me those orders');
    expect(those.outcome).toBe('clarify');
    expect(those.clarificationQuestion).toContain('THHN12GRN');
    const when = await say('Okay, uh, when did they last buy the THHN 12 white');
    expect(shown(when)).not.toContain('Sales over');
    expect(history).toHaveBeenLastCalledWith(1, 'THHN12WHT', expect.any(Number));

    // the small model matches the reply to the code offered and hands on the code alone, yet the words heard asked when, not how much
    class MatchesTheCode extends ReadsHowMuch {
      override async replyReading(input: ReplyReadingInput): Promise<ReplyReading> {
        return input.options.includes('THHN12WHT') && /white/i.test(input.reply)
          ? { option: 'THHN12WHT', asksPeriod: false }
          : super.replyReading(input);
      }
    }
    const matched = spokenThread(new MatchesTheCode());
    const matchedHistory = vi.spyOn(matched.data, 'getItemHistory');
    await matched.say('For customer 02886400, how much number twelve THHN wire did they buy this year');
    await matched.say('Can you show me those orders');
    const picked = await matched.say('Okay, when did they last buy that white one');
    expect(shown(picked)).not.toContain('Sales over');
    expect(matchedHistory).toHaveBeenLastCalledWith(1, 'THHN12WHT', expect.any(Number));

    // the 12:46 test: a colour of the family just totalled picks its code, never the code totalled last
    const fresh = spokenThread();
    const heard = vi.spyOn(fresh.data, 'getItemHistory');
    await fresh.say('For customer 02886400, how much number twelve THHN wire did they buy this year');
    await fresh.say('Show me the orders for the green one');
    expect(heard).toHaveBeenLastCalledWith(1, 'THHN12GRN', expect.any(Number));
    await fresh.say('When did they last buy the white');
    expect(heard).toHaveBeenLastCalledWith(1, 'THHN12WHT', expect.any(Number));
  });

  it('keeps the period in a no-match answer, and keeps the size when the prefix is given next', async () => {
    const { say, totalled } = spokenThread();
    const missed = await say('How much number twelve AWG XQZ wire did customer 02886400 buy this year');
    expect(missed.outcome).toBe('not_found');
    expect(shown(missed)).toContain('1 January 2025 to 30 June 2025');
    expect(shown(missed)).not.toContain('last 12 months');
    const prefixed = await say('Actually, our prefix for it is T H H');
    expect(prefixed).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory' });
    expect(shown(prefixed)).toContain('THHN12');
    expect(shown(prefixed)).toContain('1 January 2025 to 30 June 2025');
    expect((await totalled()).at(-1)).toEqual(['prefix', 'THHN12', ...YTD]);
  });

  it('totals Generac for GNR asked on its own, never the green wire', async () => {
    const { say, totalled } = spokenThread();
    const r = await say('How much GNR did customer 02886400 buy in 2025?');
    expect(r.outcome).toBe('answered');
    expect(shown(r)).toContain('GNR7171');
    expect(await totalled()).toEqual([['prefix', 'GNR', ...YTD]]);
    expect(shown(r)).not.toContain('THHN');
  });

  it('totals a code asked with a bare account number, typed', async () => {
    const data = new MockDataProvider();
    const customers = data.listCustomers.bind(data);
    vi.spyOn(data, 'listCustomers').mockImplementation(async (ids) =>
      (await customers(ids)).map((c) => (c.custId === 1 ? { ...c, accountNumber: '02886400' } : c)),
    );
    const r = await pipeline({ data }).run(randomUUID(), priya, 'How much THHN12BLK did 02886400 purchase in 2025?', 'c1');
    expect(r).toMatchObject({ outcome: 'answered', tool: 'GetInvoiceOrSkuHistory', resolvedCustId: 1 });
    expect(shown(r)).toContain('THHN12BLK');
    expect(shown(r)).toContain('1 January 2025 to 30 June 2025');
  });
});

describe('a free reply read by the small model against what was just offered or answered', () => {
  it('totals every category offered when the reply picks all of them in its own words', async () => {
    const llm = new ReadsReplies();
    const r = await askWith(llm, 'How much wire have I sold them', 'All of them');
    expect(llm.handed.map((h) => h.options)).toEqual([['WIRE/COPPER', 'WIRE/ALUMINUM', 'MISC WIRE/THHN', 'All of these']]);
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
    const said = shown(r);
    expect(said).toContain('$11,432');
    expect(said).toContain('$980');
    expect(said).toContain('$410');
    expect(validated(r)).toBe('ok');
    expect(said).not.toContain(ACCOUNT_TOTAL);
  });

  it('reads the reply against the options when the classifier takes its words for item words', async () => {
    class ReadsAllAsItems extends ReadsReplies {
      override async classify(input: ClassifyInput): Promise<Classification> {
        const c = await super.classify(input);
        if (input.text !== 'All of them') return c;
        return {
          ...c,
          intent: 'order_history',
          recommendedTool: 'GetInvoiceOrSkuHistory',
          requiresClarification: false,
          clarificationQuestion: null,
          entities: { ...c.entities, itemQuery: 'all of them' },
        };
      }
    }
    const llm = new ReadsAllAsItems();
    const r = await askWith(llm, 'How much wire have I sold them', 'All of them');
    expect(llm.handed).toHaveLength(1);
    expect(r.outcome).toBe('answered');
    expect(shown(r)).toContain('$11,432');
    expect(shown(r)).toContain('$980');
  });

  it('totals the categories of a new item question asked while a misspelling was being checked', async () => {
    const r = await askWith(
      new ReadsReplies(),
      'tell me again how much coper wire have I sold them?',
      'How much wire have I sold them',
      'All of them',
    );
    expect(r.outcome).toBe('answered');
    expect(shown(r)).toContain('$11,432');
    expect(shown(r)).toContain('$980');
  });

  it('says what period the category total just given covers when asked whether it is this year or last', async () => {
    const llm = new ReadsReplies();
    const r = await askWith(llm, 'How much copper wire have I sold them', 'Is that current year sales or previous year sales?');
    expect(llm.handed).toHaveLength(1);
    expect(llm.handed[0].lastAnswer).toContain('WIRE/COPPER');
    expect(r.outcome).toBe('answered');
    const said = shown(r);
    expect(said).toContain('WIRE/COPPER');
    expect(said).toContain('last 12 months');
    expect(said).toContain('June 2025');
    expect(said).not.toContain('Do you mean');
    expect(said).not.toContain('$');
  });

  // the readings the classifier has made of the period question straight after an item total, none of them a clarification
  const PERIOD_ASKED = 'Is that current year sales or previous year sales?';
  const misread: Record<string, Partial<Classification>> = {
    'item words': { intent: 'order_history', recommendedTool: 'GetInvoiceOrSkuHistory' },
    'the total again': { intent: 'order_history', recommendedTool: 'GetInvoiceOrSkuHistory' },
    'the yearly figures': { intent: 'revenue_facts', recommendedTool: 'GetRevenueSummary' },
  };
  const itemsOf: Record<string, Partial<ClassificationEntities>> = {
    'item words': { itemQuery: 'current year sales or previous year sales', itemTotal: true },
    'the total again': { itemQuery: 'WIRE/COPPER', itemTotal: true },
    'the yearly figures': { itemTotal: false },
  };
  const readsThePeriodQuestionAs = (how: string) =>
    new (class extends ReadsReplies {
      override async classify(input: ClassifyInput): Promise<Classification> {
        const c = await super.classify(input);
        if (input.text !== PERIOD_ASKED) return c;
        return {
          ...c,
          ...misread[how],
          candidateIntents: [misread[how].intent as IntentName],
          requiresClarification: false,
          clarificationQuestion: null,
          entities: { ...c.entities, ...itemsOf[how] },
        };
      }
    })();

  for (const how of Object.keys(misread)) {
    it(`says the period of the category total just given when the question is read as ${how}`, async () => {
      const llm = readsThePeriodQuestionAs(how);
      const r = await askWith(llm, 'How much copper wire have I sold them', PERIOD_ASKED);
      expect(llm.handed.map((h) => h.reply)).toEqual([PERIOD_ASKED]);
      expect(r.outcome).toBe('answered');
      const said = shown(r);
      expect(said).toContain('WIRE/COPPER');
      expect(said).toContain('last 12 months');
      expect(said).toContain('June 2025');
      expect(said).not.toContain('$');
      expect(said).not.toContain(ACCOUNT_TOTAL);
    });

    it(`says the period of the total of all the categories offered when the question is read as ${how}`, async () => {
      const llm = readsThePeriodQuestionAs(how);
      const r = await askWith(llm, 'How much wire have I sold them', 'All of these', PERIOD_ASKED);
      expect(r.outcome).toBe('answered');
      const said = shown(r);
      expect(said).toContain('last 12 months');
      expect(said).toContain('June 2025');
      expect(said).not.toContain('$');
      expect(said).not.toContain('not_found');
    });
  }

  it('answers a new question straight after an item total as asked when the small model reads no period in it', async () => {
    const llm = new ReadsReplies(['How much THHN12BLK have I sold them']);
    const r = await askWith(llm, 'How much copper wire have I sold them', 'How much THHN12BLK have I sold them');
    expect(llm.handed.map((h) => h.reply)).toEqual(['How much THHN12BLK have I sold them']);
    expect(r.outcome).toBe('answered');
    expect(shown(r)).toContain('$1,805');
  });

  it('says the period of the total when the model names the account in play spaced and cased its own way', async () => {
    class NamesItLoosely extends ReadsReplies {
      override async classify(input: ClassifyInput): Promise<Classification> {
        const c = await super.classify(input);
        if (input.text !== 'Is that current year sales or previous year sales?') return c;
        return { ...c, entities: { ...c.entities, customerName: 'WILLIAMS  collective' } };
      }
    }
    const llm = new NamesItLoosely();
    const r = await askWith(llm, 'How much copper wire have I sold them', 'Is that current year sales or previous year sales?');
    expect(llm.handed).toHaveLength(1);
    expect(r.outcome).toBe('answered');
    expect(shown(r)).toContain('last 12 months');
    expect(shown(r)).not.toContain('Do you mean');
  });

  it('reads the yearly figures again with their dates when asked whether they are this year or last', async () => {
    const llm = new ReadsReplies();
    const r = await askWith(llm, 'What is the revenue for Williams Collective?', 'Is that current year sales or previous year sales?');
    expect(llm.handed).toHaveLength(1);
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('revenue_facts');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(r.answer?.written).toContain('Dates covered:');
    expect(shown(r)).not.toContain('Do you mean');
  });

  it('behaves as it did with no reading when the reply is read as picking nothing', async () => {
    const llm = new ReadsReplies(['The cheaper one', 'Is that current year sales or previous year sales?']);
    const without = Object.assign(new ReadsHowMuch(), { replyReading: undefined });
    for (const said of [
      ['How much wire have I sold them', 'The cheaper one'],
      ['How much copper wire have I sold them', 'Is that current year sales or previous year sales?'],
    ]) {
      const read = await askWith(llm, ...said);
      const unread = await askWith(without, ...said);
      expect(read.outcome).toBe(unread.outcome);
      expect(read.clarificationQuestion).toBe(unread.clarificationQuestion);
      expect(read.clarificationOptions).toEqual(unread.clarificationOptions);
      expect(shown(read)).toBe(shown(unread));
    }
    expect(llm.handed).toHaveLength(2);
  });

  it('never asks the small model when the reply is an option offered or the words already ask the period', async () => {
    const llm = new ReadsReplies();
    expect((await askWith(llm, 'How much wire have I sold them', 'WIRE/COPPER')).outcome).toBe('answered');
    expect((await askWith(llm, 'How much wire have I sold them', 'All of these')).outcome).toBe('answered');
    expect((await askWith(llm, 'How much copper wire have I sold them', 'What period does that cover?')).outcome).toBe('answered');
    expect(llm.handed).toEqual([]);
  });

  it('takes only an option offered from what the model writes back', () => {
    const offered = ['WIRE/COPPER', 'All of these'];
    expect(replyReadingFrom('{"option": "all of these", "asksPeriod": false}', offered)).toEqual({
      option: 'All of these',
      asksPeriod: false,
    });
    expect(replyReadingFrom('{"option": "WIRE/ALUMINUM", "asksPeriod": false}', offered).option).toBeNull();
    expect(replyReadingFrom('{"option": null, "asksPeriod": true}', offered)).toEqual({ option: null, asksPeriod: true });
    expect(replyReadingFrom('not json', offered)).toEqual({ option: null, asksPeriod: false });
  });
});

describe('when they last bought a kind of product named in words', () => {
  it('finds the category from its words in any order, as the total does', async () => {
    const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
    const res = await router().runHistory({
      customer: williams,
      scope: priya,
      itemCode: null,
      invoiceNumber: null,
      itemQuery: 'supplies plumbing',
    });
    expect(res.status).toBe('ok');
    if (res.status === 'ok') expect(res.list.title).toBe('Plumbing Supplies order history');
  });
});

describe('a colour said after an item total', () => {
  it('is never a code of another size than the one named', async () => {
    const { heldItemHint } = await import('../src/pipeline/item-follow-up');
    const held = (codes: string[]) =>
      ({
        lastIntent: 'order_history',
        activeCustomer: { custId: 7 },
        heldItems: { custId: 7, phrase: 'THHN wire', ask: 'THHN', codes, between: null },
      }) as unknown as Parameters<typeof heldItemHint>[1];
    // the 12:00 test, where only the 500 MCM codes were held and "size twelve in white" was answered as THHN500WHT
    const fiveHundreds = held(['THHN500', 'THHN500BLU', 'THHN500RED', 'THHN500WHT']);
    expect(heldItemHint('Okay, but what about the size twelve in white', fiveHundreds)?.entities.itemCode ?? null).toBeNull();
    expect(heldItemHint('and the white', fiveHundreds)?.entities.itemCode).toBe('THHN500WHT');
    const both = held(['THHN500WHT', 'THHN12WHT', 'THHN12BLK']);
    expect(heldItemHint('what about the size twelve in white', both)?.entities.itemCode).toBe('THHN12WHT');
    expect(heldItemHint('show me the orders for the white', both)).toBeNull();
  });
});

describe('a new product question asked while another is held', () => {
  it('holds the new question, not the one it replaced', async () => {
    const state = new ConversationStateStore();
    const run = pipeline({ llm: new ReadsHowMuch(), state });
    const session = randomUUID();
    await run.run(session, priya, 'What are Williams Collective sales?', 'c0');
    expect((await run.run(session, priya, 'How much wire have I sold them', 'c1')).outcome).toBe('clarify');
    expect((await run.run(session, priya, 'How much thhn have I sold them', 'c2')).outcome).toBe('clarify');
    expect(state.peek(session, priya)?.pendingClarification?.originalText).toBe('How much thhn have I sold them');
  });
});

describe('a new item total asked while a category pick is waiting', () => {
  // live the small model can read a question about another product as the category it might belong to
  class PicksCopper extends ReadsHowMuch {
    override async replyReading(): Promise<ReplyReading> {
      return { option: 'WIRE/COPPER', asksPeriod: false };
    }
  }

  it('asks about the item named, not the category the small model read it as', async () => {
    const r = await askWith(new PicksCopper(), 'How much wire have I sold them', 'How much submarine cable have I sold them');
    expect(r.outcome).toBe('not_found');
    expect(shown(r)).not.toContain('$10,042');
    expect(shown(r)).not.toContain(ACCOUNT_TOTAL);
  });

  it('takes the pick when the item named shares a word with it', async () => {
    const r = await askWith(new PicksCopper(), 'How much wire have I sold them', 'How much copper wire have I sold them');
    expect(r.outcome).toBe('answered');
    expect(shown(r)).toContain('$10,042');
  });
});
