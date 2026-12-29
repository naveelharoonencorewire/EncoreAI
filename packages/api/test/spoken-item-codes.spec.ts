import { describe, it, expect } from 'vitest';
import type { Classification, CustomerRef, GeneratedAnswer, Whisper } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { heldWithItems } from '../src/answer/answer-layout';
import { heldListAnswer } from '../src/answer/portfolio-answer';
import { scorecardAnswer } from '../src/answer/scorecard-answer';
import { itemsInWords, namedItemsSaid, peerItemsSaid, whisperItems } from '../src/answer/speakable';
import { fromLedger } from '../src/data/reorder-point';
import { planRow } from '../src/data/week-plan-rows';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// every answer that writes an item code says what voice reads in its place, so no path spells a code out

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
const priya = scopeFromToken('priya');
const answers = new AnswerGenerationService(new FakeLlmProvider());

const reorder: Whisper = {
  id: 'w-210',
  custId: 1,
  customerName: 'Williams Collective',
  category: 'Revenue',
  channelId: 210,
  channelDescription: 'Reorder Point',
  text: 'This account has purchased item 239121 41 times over the last year.',
  shortText: null,
  spokenText: null,
  productCategory: '746227',
  opportunityGap: null,
  realisticOpportunity: null,
  revenueImpact: null,
  grossProfitImpact: null,
  rank: 1,
  evidence: { asOf: 'March 2026', source: 'NudgeWhispers' },
};

const quiet = { productId: 746227, orders: 17, sales: 620_385.77, lastBought: '2025-12-29', anchor: '2026-03-31' };

describe('a whisper sentence Nudge writes', () => {
  it('says a reorder point item with letters in its code by maker and group', () => {
    const [w] = fromLedger([{ whisper: reorder, itemRef: '746227' }], [{ ...quiet, code: 'SQD -GV1G09', group: 'Control' }]);
    expect(w.text).toContain('item SQD -GV1G09');
    const said = itemsInWords(w.text, whisperItems([w]));
    expect(said).toContain('They ordered Schneider Electric Control item 17 times');
    expect(said).not.toContain('GV1G09');
  });

  it('says an item with no code of theirs as an item, never its id', () => {
    const [w] = fromLedger(
      [{ whisper: reorder, itemRef: '746227' }],
      [{ ...quiet, code: '#746227', group: 'Items not in their product list' }],
    );
    expect(itemsInWords(w.text, whisperItems([w]))).toContain('They ordered item 17 times');
  });

  it('never says a product id kept where the group would be', () => {
    const items = whisperItems([{ text: 'Purchased item 176040 34 times.', productCategory: '746227' }]);
    expect(itemsInWords('Purchased item 176040 34 times.', items)).toBe('Purchased item 34 times.');
  });

  it('leaves the group off a plan for the week on the channels that keep a product id or the code there', () => {
    const row = { custId: 1, name: 'Acme', category: 'Revenue', channel: 'Reorder Point', said: null, grossProfit: 10, revenue: null };
    expect(planRow({ ...row, channelId: 210, product: '746227' }).group).toBeNull();
    expect(planRow({ ...row, channelId: 310, product: '785092' }).group).toBeNull();
    expect(planRow({ ...row, channelId: 307, product: 'TB  -58C1   (N) - TB  -58C1 (N)' }).group).toBeNull();
    expect(planRow({ ...row, channelId: 203, product: 'Lighting' }).group).toBe('Lighting');
  });
});

describe('their same item and key item sentences', () => {
  const said = (text: string, productCategory: string | null = null): string =>
    itemsInWords(text, whisperItems([{ text, productCategory }]));

  it('says the same item by its maker, with the code written twice and padded', () => {
    const text =
      'This customer has placed 51 orders over the past year for the same item - ABBP-C129A539G01   (M) - ABBP-C129A539G01              (M), worth a total of $304,529.';
    expect(said(text, 'ABBP-C129A539G01   (M) - ABBP-C129A539G01              (M)')).toBe(
      'This customer has placed 51 orders over the past year for the same item, worth a total of $304,529.',
    );
    expect(said('This customer has placed 40 orders over the past year for the same item - WAGO-249-119, worth a total of $313.')).toBe(
      'This customer has placed 40 orders over the past year for the same WAGO item, worth a total of $313.',
    );
  });

  it('says the short form the same way', () => {
    expect(said("They've placed 69 orders for SQD -LC1D32F7, over the last year, worth a total of $3,907.")).toBe(
      "They've placed 69 orders for the same Schneider Electric item, over the last year, worth a total of $3,907.",
    );
    expect(said("They've placed 50 orders for 38038, over the last year, worth a total of $10,975.")).toBe(
      "They've placed 50 orders for the same item, over the last year, worth a total of $10,975.",
    );
  });

  it('says a key item by its maker, and leaves out one with nothing to say of it', () => {
    expect(
      said(
        'This customer has a key item that they purchase at high volume: SIEM-22EUE32AA. They placed 6 orders in the last year worth $7,269.',
      ),
    ).toBe(
      'This customer has a key item that they purchase at high volume, a Siemens item. They placed 6 orders in the last year worth $7,269.',
    );
    expect(
      said(
        'This customer has a key item that they purchase at high volume: 62176. They placed 6 orders in the last year worth $7,948.',
        '785092',
      ),
    ).toBe('This customer has a key item that they purchase at high volume. They placed 6 orders in the last year worth $7,948.');
    expect(
      said('This customer has a key item that they purchase at high volume: KIT. They placed 25 orders in the last year worth $1,298.'),
    ).not.toContain('KIT');
  });

  it('leaves a list place off an item with no maker, since the sentence is about that item alone', () => {
    const key = (code: string): string => `This customer has a key item that they purchase at high volume: ${code}. They placed 6 orders.`;
    const same = (code: string): string =>
      `This customer has placed 9 orders over the past year for the same item - ${code}, worth a total of $5.`;
    const texts = [key('WGMN-N412302408SS3PTC-3794383A006'), key('WGMN-N412302416SS3PTC-3794383A001'), same('643172'), same('691714')];
    const items = whisperItems(texts.map((text) => ({ text, productCategory: null })));
    expect(texts.map((t) => itemsInWords(t, items))).toEqual([
      'This customer has a key item that they purchase at high volume. They placed 6 orders.',
      'This customer has a key item that they purchase at high volume. They placed 6 orders.',
      'This customer has placed 9 orders over the past year for the same item, worth a total of $5.',
      'This customer has placed 9 orders over the past year for the same item, worth a total of $5.',
    ]);
  });

  it('takes the code off wherever else the answer writes it, padded or not', () => {
    const items = whisperItems([
      {
        text: 'This customer has a key item that they purchase at high volume: TB  -CCG                        (N). They placed 7 orders.',
        productCategory: null,
      },
    ]);
    expect(itemsInWords('Their key item is TB -CCG (N), bought 7 times.', items)).not.toMatch(/CCG|\(N\)/);
  });
});

describe('an order history for one item', () => {
  it('says the item in the title by its maker, never its code', async () => {
    const res = await router().runHistory({ customer: williams, scope: priya, itemCode: '4325394', invoiceNumber: null });
    if (res.status !== 'ok') throw new Error(`expected ok, got ${res.status}`);
    const answer = answers.items(res.list, 'item_history');
    expect(answer.written).toContain('order history for item 4325394');
    expect(itemsInWords(answer.spoken, answer.spokenItems)).not.toContain('4325394');
  });

  it('says an item it found no orders of the same way', async () => {
    const res = await router().runHistory({ customer: williams, scope: priya, itemCode: 'SQD -ZZ999', invoiceNumber: null });
    if (res.status !== 'not_found') throw new Error(`expected not_found, got ${res.status}`);
    const said = itemsInWords(res.message, namedItemsSaid(res.namedItems ?? []));
    expect(said).toBe("I don't have any orders of Schneider Electric item for Williams Collective.");
  });
});

// the live classifier files a who-makes question as a trade question
class ReadsItAsTrade extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return /\bwho makes\b/i.test(req.text) ? { ...c, intent: 'industry_knowledge', entities: { ...c.entities, customerName: null } } : c;
  }
}

describe('who makes an item', () => {
  it('names the maker out loud without reading the code back', async () => {
    const r = await pipeline({ llm: new ReadsItAsTrade() }).run('ic1', scopeFromToken('dana'), 'who makes item SQD-QO120', 'c1');
    expect(r.answer?.written).toBe('By your item code, SQD-QO120 is from Schneider Electric.');
    expect(itemsInWords(r.answer?.spoken ?? '', r.answer?.spokenItems)).toBe('By your item code, that item is from Schneider Electric.');
  });

  it('says a numbered item names nobody without reading the number', async () => {
    const r = await pipeline({ llm: new ReadsItAsTrade() }).run('ic2', scopeFromToken('dana'), 'Who makes item 7281?', 'c1');
    expect(itemsInWords(r.answer?.spoken ?? '', r.answer?.spokenItems)).toMatch(/^That item is one of your own item codes/);
  });
});

describe('whisper sentences quoted inside other answers', () => {
  const sentence = 'Purchased item 176040 34 times in the last year.';

  it('a plan for the week, and the rest of it', () => {
    const entries = [{ name: 'Acme', rank: 1, facts: [{ key: 'plan_said', label: 'It says', value: null, display: sentence }] }];
    const held = heldListAnswer('the rest of your plan', entries, true, 'Nothing more.');
    for (const c of held.factualClaims) expect(itemsInWords(c, held.spokenItems)).not.toContain('176040');
  });

  it('the largest opportunity beside a scorecard', async () => {
    const c = await router().runScorecard({ customers: [williams], scope: priya });
    const answer = scorecardAnswer(c, false, sentence);
    expect(answer.written).toContain('176040');
    for (const claim of answer.factualClaims) expect(itemsInWords(claim, answer.spokenItems)).not.toContain('176040');
  });

  it('the ranked whispers a recommendation is handed', () => {
    const items = peerItemsSaid({
      customer: williams,
      asOf: '2025-06-30',
      line: 'Enclosures',
      application: null,
      pool: null,
      strengths: [],
      gaps: [],
      lineBought: null,
      makersTheyBuy: [],
      whispers: [sentence],
      peerItems: [],
      facts: [],
      partial: false,
    });
    expect(itemsInWords(sentence, items)).toBe('Purchased item 34 times in the last year.');
  });
});

describe('lines held back for more', () => {
  it('keep the spoken items of the answer they came from', () => {
    const answer: GeneratedAnswer = {
      spoken: 'Item RTL -3302100, sales $5.',
      written: '',
      factualClaims: [],
      suggestedTalkingPoints: [],
      heldBack: { lines: ['Item RTL -3302100, last year $4.'], noun: 'figures' },
      spokenItems: [{ shown: 'Item RTL -3302100', said: 'Rittal Enclosures item' }],
    };
    const held = heldWithItems(answer);
    expect(itemsInWords(held?.lines[0] ?? '', held?.items)).toBe('Rittal Enclosures item, last year $4.');
    expect(heldWithItems({ ...answer, heldBack: undefined })).toBeNull();
  });
});
