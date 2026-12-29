import { describe, it, expect } from 'vitest';
import type { CustomerRef, Whisper } from '@nudge/shared';
import type { ReorderPointRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { daysQuiet, fromLedger, reorderPointText, stillQuiet } from '../src/data/reorder-point';
import { recentlyQuiet } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// their channel 210 says "purchased item 239121 41 times over the last year" where the ledger holds 41 invoice lines on 17 orders over two years

const flagged: ReorderPointRow = {
  productId: 746227,
  code: '239121',
  group: 'Misc Material',
  orders: 17,
  sales: 620_385.77,
  lastBought: '2025-12-29',
  anchor: '2026-03-31',
};

const whisper = (channelId: number, text: string): Whisper => ({
  id: `137110-${channelId}`,
  custId: 137110,
  customerName: 'DYNALECTRIC COMPANY',
  category: 'Revenue',
  channelId,
  channelDescription: 'Reorder Point',
  text,
  shortText: 'This account placed 41 orders of item 239121 in the last year.',
  spokenText: null,
  productCategory: null,
  opportunityGap: null,
  realisticOpportunity: null,
  revenueImpact: null,
  grossProfitImpact: null,
  rank: 9,
  evidence: { asOf: 'March 2026', source: 'WhisperCustRankingsCh5' },
});

const THEIRS = 'This account has purchased item 239121 41 times over the last year, making it one of their core items.';

describe('the reorder point sentence is counted off the ledger', () => {
  it('states orders, sales and the quiet days over the two years their table covers', () => {
    expect(reorderPointText(flagged)).toBe(
      'They ordered item 239121 17 times in the two years to 31 March 2026, $620,386 in all, and have not ordered it since 29 December 2025, 92 days before their data ends.',
    );
    expect(daysQuiet(flagged)).toBe(92);
  });

  it('keeps only items still quiet for their 60 days, largest first', () => {
    const recent = { ...flagged, productId: 2, sales: 9_000, lastBought: '2026-02-15' };
    const small = { ...flagged, productId: 3, sales: 5_000, lastBought: '2026-01-30' };
    expect(stillQuiet([small, recent, flagged]).map((r) => r.productId)).toEqual([746227, 3]);
    expect(stillQuiet([{ ...flagged, orders: 0 }])).toEqual([]);
  });

  it('replaces their words, drops their short form, and drops an item the ledger does not back', () => {
    const out = fromLedger(
      [
        { whisper: whisper(210, THEIRS), itemRef: '746227' },
        { whisper: whisper(210, THEIRS), itemRef: '774545' },
        { whisper: whisper(203, 'Sales of Misc Material were $404,568 in the most recent quarter.'), itemRef: '746227' },
      ],
      [flagged],
    );
    expect(out).toHaveLength(2);
    expect(out[0].text).toContain('17 times in the two years to 31 March 2026');
    expect(out[0].text).not.toContain('over the last year');
    expect(out[0].shortText).toBeNull();
    expect(out[1].channelId).toBe(203);
  });
});

describe('the lapsed answer carries what stopped inside six months', () => {
  const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
  const run = (data: MockDataProvider) =>
    router(data).runItems({
      customer: williams,
      scope: scopeFromToken('priya'),
      sort: 'sales',
      view: 'lapsed',
    });

  it('lists their flagged items under the six month list, without repeating one already on it', async () => {
    const list = await run(new MockDataProvider());
    expect(list.also?.title).toBe('items they ordered often in the two years to 30 June 2025 and have not ordered for 60 days or more');
    expect(list.also?.items.map((it) => it.code)).toEqual(['WM-3310']);
    const answer = new AnswerGenerationService(new FakeLlmProvider()).items(list);
    expect(answer.written).toContain('### Also items they ordered often in the two years to 30 June 2025');
    expect(answer.written).toContain(
      'Wire Management (WM-3310) - Sales in those two years $42,300, Orders in those two years 17, Last bought 2025-04-11',
    );
    expect(answer.spoken).toContain('Also items they ordered often');
    expect(new ValidationService().validateItemList(answer, list).ok).toBe(true);
  });

  it('says when it holds more than it shows, and skips what the first list already named', () => {
    const rows = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...flagged, productId: n, code: `C${n}` }));
    const also = recentlyQuiet(rows, new Set(['C1']));
    expect(also?.items.map((it) => it.code)).toEqual(['C2', 'C3', 'C4', 'C5', 'C6']);
    expect(also?.partial).toBe(true);
    expect(recentlyQuiet(rows.slice(0, 3), new Set())?.partial).toBe(false);
    expect(recentlyQuiet([flagged], new Set(['239121']))).toBeNull();
  });

  it('still answers with the six month list when the reorder read fails', async () => {
    class Failing extends MockDataProvider {
      override async getReorderPointItems(): Promise<ReorderPointRow[]> {
        throw new Error('Timeout: Request failed to complete in 20000ms');
      }
    }
    const list = await run(new Failing());
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.also).toBeNull();
  });
});
