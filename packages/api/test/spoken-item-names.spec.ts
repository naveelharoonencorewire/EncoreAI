import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AccountItem, ItemSort } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { buildItem } from '../src/data/item-facts';
import type { ReturnsDetail } from '../src/data/returns-facts';
import { itemsInWords, peerItemsSaid, shownItem, spokenItemNames, whisperItems } from '../src/answer/speakable';
import { pipeline, router } from './support/pipeline';

// a code read aloud is spelt out a character at a time, so voice says the maker and the group and the screen keeps the code

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');

// the shape that produced it: the readable half of the label is itself an item code
class CodeNamedItems extends MockDataProvider {
  override async getItems(_custId: number, _limit: number, _sort: ItemSort): Promise<AccountItem[]> {
    return [
      buildItem({
        productCategory: null,
        itemCode: 'N',
        itemDescription: 'SIEM-A6X30175050',
        annualSales: 30_641,
        annualQty: 8,
        annualInvoices: 8,
        annualGpRate: 0.09,
      }),
      buildItem({
        productCategory: 'Lighting',
        itemCode: 'LT-5521',
        itemDescription: null,
        annualSales: 15_055,
        annualQty: 35,
        annualInvoices: 1,
        annualGpRate: 0.12,
      }),
    ];
  }
}

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

const BOOK = 'Is my business growing or shrinking year over year? In total, by product group, down to sku.';

describe('a spoken item name', () => {
  it('says the maker and the description or group and never the code or part number', () => {
    expect(spokenItemNames([shownItem('SIEM-A6X30175050 (N)')])).toEqual(['Siemens item']);
    expect(spokenItemNames([shownItem('SQD -GV1G09')])).toEqual(['Schneider Electric item']);
    expect(spokenItemNames([shownItem('Lighting (LT-5521)')])).toEqual(['Lighting']);
    expect(spokenItemNames([shownItem('Plumbing Supplies (4325394)')])).toEqual(['Plumbing Supplies']);
  });

  it('says an item with no maker and no group as an item, never its code', () => {
    expect(spokenItemNames([shownItem('ZZZZ-1234')])).toEqual(['item']);
  });

  it('keeps a short readable name with a number in it, since a code is written in capitals', () => {
    expect(spokenItemNames([shownItem('Contactor 40A')])).toEqual(['Contactor 40A']);
    expect(spokenItemNames([shownItem('Enclosure 12x10')])).toEqual(['Enclosure 12x10']);
  });

  // a top five can be four Enclosures lines, and then the rep hears one name four times
  it('tells repeats apart by their place in the list rather than their part number', () => {
    const LIVE = [
      'Enclosures (RTL -3302100)',
      'Enclosures (RTL -3304540)',
      'Machine Safety (GRAC-R-3MT-VI-KIT)',
      'Enclosures (RTL -3305540)',
    ];
    const said = spokenItemNames(LIVE.map((l) => shownItem(l)));
    expect(said[0]).toBe('the first Rittal Enclosures');
    expect(said[1]).toBe('the second Rittal Enclosures');
    expect(said[3]).toBe('the third Rittal Enclosures');
    expect(said[2]).not.toMatch(/\d/);
  });

  it('swaps every way a label is written and leaves money alone', () => {
    const items = [
      { shown: '4325394 (Plumbing Supplies)', said: 'Plumbing Supplies item' },
      { shown: '4325394', said: 'Plumbing Supplies item' },
    ];
    expect(itemsInWords('- 4325394 (Plumbing Supplies) - Change on last year -$30,000', items)).toBe(
      '- Plumbing Supplies item - Change on last year -$30,000',
    );
    expect(itemsInWords('4325394 change: -$30,000, not $14325394', items)).toBe('Plumbing Supplies item change: -$30,000, not $14325394');
  });
});

describe('the spoken item list', () => {
  it('does not read an internal code or part number out to a rep', async () => {
    const r = new SalesToolRouter(new CodeNamedItems(), new CacheService());
    const list = await r.runItems({ customer: williams, scope, sort: 'sales' });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).items(list);
    expect(answer.spoken).not.toMatch(/A6X30175050|LT-5521/);
    expect(answer.spoken).toContain('Siemens item');
    // the screen still carries their own string, which is what a rep types into their own system
    expect(answer.written).toContain('SIEM-A6X30175050');
    for (const claim of answer.factualClaims) expect(itemsInWords(claim, answer.spokenItems)).not.toMatch(/A6X30175050|LT-5521/);
  });

  it('still passes validation, since renaming an item introduces no figure', async () => {
    const r = new SalesToolRouter(new CodeNamedItems(), new CacheService());
    const list = await r.runItems({ customer: williams, scope, sort: 'sales' });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).items(list);
    expect(new ValidationService().validateItemList(answer, list).violations).toEqual([]);
  });
});

// the product name on a return can be the bare item number, with the group beside it
class CodedReturns extends MockDataProvider {
  override async getReturnsDetail(): Promise<ReturnsDetail> {
    return { lastReturn: '1 May 2025', products: [{ productId: 1, name: '13639', group: 'Lighting', count: 4, value: 900 }] };
  }
}

describe('the most returned item, out loud', () => {
  it('is said by its group, and the screen keeps the number', async () => {
    const r = new SalesToolRouter(new CodedReturns(), new CacheService());
    const metrics = await r.runReturns({ customer: williams, scope: scopeFromToken('priya') });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).returns(metrics);
    expect(answer.written).toContain('13639');
    const said = answer.factualClaims.map((c) => itemsInWords(c, answer.spokenItems));
    expect(said).toContain('Most returned: Lighting item');
    expect(said.join('\n')).not.toContain('13639');
  });

  it('keeps a readable product name as it is', async () => {
    const r = new SalesToolRouter(new MockDataProvider(), new CacheService());
    const metrics = await r.runReturns({ customer: williams, scope: scopeFromToken('priya') });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).returns(metrics);
    expect(answer.factualClaims.map((c) => itemsInWords(c, answer.spokenItems))).toContain('Most returned: Contactor 40A');
  });
});

describe('codes inside sentences', () => {
  it('says a whisper item by the group it is filed under', () => {
    const items = whisperItems([{ text: 'Purchased item 176040 34 times in the last year.', productCategory: 'Lighting' }]);
    expect(itemsInWords('Purchased item 176040 34 times in the last year.', items)).toBe(
      'Purchased Lighting item 34 times in the last year.',
    );
  });

  it('says a peer item in a recommendation by its line, in what is said and in what is handed over', () => {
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
      whispers: [],
      peerItems: [{ code: 'RTL -3302100', description: null, accounts: 12, theyBuy: false }],
      facts: [],
      partial: false,
    });
    expect(itemsInWords('item RTL -3302100 is bought by 12 other accounts of their type', items)).toBe(
      'Rittal Enclosures item is bought by 12 other accounts of their type',
    );
  });
});

describe('the whole book down to the item, out loud', () => {
  it('hands voice the items by group and never by code', async () => {
    const { result } = await voice().executeToolCall(
      scope,
      { sessionId: randomUUID(), callId: 'c1', name: 'GetPortfolio', arguments: { heard: BOOK } },
      randomUUID(),
    );
    expect(result.outcome).toBe('answered');
    const all = [result.spoken, ...result.figures].join('\n');
    expect(all).not.toMatch(/4325394|LT-5521/);
    expect(result.figures.some((f) => f.startsWith('Plumbing Supplies item change: down $'))).toBe(true);
  });

  it('keeps the codes on the typed answer', async () => {
    const r = await pipeline().run('bk1', scope, BOOK, 'c1');
    expect(r.answer?.written).toContain('- 4325394 (Plumbing Supplies) - Change on last year');
  });
});
