import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { AccountItem, ItemSort, RealtimeToolCallResult, Whisper } from '@nudge/shared';
import type { FrequentItemRow, LapsedItemRow, NudgeDataProvider, PeriodItemRow } from '../src/data/data-provider';
import { cappedNotice } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { BRIEFING_TOP_N, ITEM_TOP_N, SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { scopeFromToken } from '../src/auth/permission';
import { buildItem } from '../src/data/item-facts';

// a list cut to five reads as the whole answer, and leaves the model to fill a rep's "top ten" from its own knowledge

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');

// twice the cap in every item shape, so each view has something beyond its slice to declare
class ManyItems extends MockDataProvider {
  override async getItems(_custId: number, limit: number, _sort: ItemSort): Promise<AccountItem[]> {
    return this.rows(limit);
  }
  override async getSmallestItems(_custId: number, limit: number, _sort: ItemSort): Promise<AccountItem[]> {
    return this.rows(limit);
  }
  override async getLapsedItems(_custId: number, limit: number): Promise<LapsedItemRow[]> {
    return Array.from({ length: Math.min(limit, ITEM_TOP_N * 2) }, (_, i) => ({
      code: `LAPSED-${i}`,
      group: 'Lighting',
      wasWorth: 1_000 - i,
      lastBought: '2025-03-18',
    }));
  }
  override async getItemsInPeriod(_custId: number, _days: number, limit: number): Promise<PeriodItemRow[]> {
    return Array.from({ length: Math.min(limit, ITEM_TOP_N * 2) }, (_, i) => ({
      code: `PERIOD-${i}`,
      group: 'Lighting',
      sales: 1_000 - i,
      units: 10,
      orders: 2,
    }));
  }
  override async getFrequentItems(_custId: number, limit: number): Promise<FrequentItemRow[]> {
    return Array.from({ length: Math.min(limit, ITEM_TOP_N * 2) }, (_, i) => ({
      code: `OFTEN-${i}`,
      group: 'Lighting',
      orders: 40 - i,
      sales: 1_000 - i,
    }));
  }
  private rows(limit: number): AccountItem[] {
    return Array.from({ length: Math.min(limit, ITEM_TOP_N * 2) }, (_, i) =>
      buildItem({
        productCategory: 'Lighting',
        itemCode: `CODE-${i}`,
        itemDescription: null,
        annualSales: 1_000 - i,
        annualQty: 10,
        annualInvoices: 2,
        annualGpRate: 0.1,
      }),
    );
  }
}

const router = (data: NudgeDataProvider = new ManyItems()): SalesToolRouter => new SalesToolRouter(data, new CacheService());

function voice(data: NudgeDataProvider = new ManyItems()): RealtimeService {
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

function call(args: Record<string, unknown>, data: NudgeDataProvider = new ManyItems()): Promise<RealtimeToolCallResult> {
  return voice(data)
    .executeToolCall(
      scope,
      { sessionId: 's', callId: 'c1', name: 'GetCustomerItems', arguments: { customerName: williams.name, ...args } },
      randomUUID(),
    )
    .then((r) => r.result);
}

describe('an item list says when it holds only the top few', () => {
  it.each([
    ['top', {}],
    ['smallest', { view: 'smallest' as const }],
    ['lapsed', { view: 'lapsed' as const }],
    ['over a window', { window: 'last_month' as const }],
  ])('declares the cap on the %s view', async (_name, req) => {
    const list = await router().runItems({ customer: williams, scope, sort: 'sales', ...req });
    expect(list.items).toHaveLength(ITEM_TOP_N);
    expect(list.partial).toBe(true);
  });

  it('declares no cap when the account holds no more than the cap', async () => {
    // exactly the cap and not one more, which is the case that must stay silent
    class ExactlyTheCap extends MockDataProvider {
      override async getItems(custId: number, _limit: number, sort: ItemSort): Promise<AccountItem[]> {
        return (await super.getItems(custId, ITEM_TOP_N, sort)).slice(0, ITEM_TOP_N);
      }
    }
    const list = await router(new ExactlyTheCap()).runItems({ customer: williams, scope, sort: 'sales' });
    expect(list.items).toHaveLength(ITEM_TOP_N);
    expect(list.partial).toBe(false);
  });

  it('declares the cap on the items they order most often', async () => {
    const list = await router().runFrequentItems({ customer: williams, scope });
    expect(list.items).toHaveLength(ITEM_TOP_N);
    expect(list.partial).toBe(true);
  });

  it('declares no cap on the often ordered items when there are no more than the cap', async () => {
    class FiveOften extends ManyItems {
      override async getFrequentItems(custId: number, limit: number): Promise<FrequentItemRow[]> {
        return (await super.getFrequentItems(custId, limit)).slice(0, ITEM_TOP_N);
      }
    }
    const list = await router(new FiveOften()).runFrequentItems({ customer: williams, scope });
    expect(list.items).toHaveLength(ITEM_TOP_N);
    expect(list.partial).toBe(false);
  });

  it('says so on screen, so a rep who asked for ten knows five is not the answer', async () => {
    const list = await router().runItems({ customer: williams, scope, sort: 'sales' });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).items(list);
    expect(answer.written.toLowerCase()).toContain('more');
  });

  it('hands the voice model a notice naming what it does not hold', async () => {
    const r = await call({});
    expect(r.partial).toBeTruthy();
    expect(r.partial).toContain('NOT in it');
  });

  it('offers the model no number it was never served', async () => {
    const r = await call({});
    // the count of what is held back is not a figure any tool read, so claiming one is the fault the notice exists to prevent
    const allowed = r.figures.join(' ');
    for (const n of (r.partial ?? '').match(/\d[\d,]*/g) ?? []) {
      expect(`${allowed} ${String(ITEM_TOP_N)}`).toContain(n);
    }
  });
});

describe('the notice for a list whose length nobody counted', () => {
  it('says there are more without inventing how many', () => {
    const notice = cappedNotice('items');
    expect(notice).toContain('NOT in it');
    // no digits at all, since the count held back is a figure no tool read
    expect(notice.match(/\d+/g)).toBeNull();
  });

  // told only what not to name, the spoken model ended half its answers with "I cannot name any beyond these"
  it('gives the answer a way to end that is not a refusal', () => {
    const notice = cappedNotice('items');
    expect(notice).toContain('Say the ones listed as the leading items');
    expect(notice).toMatch(/never add a line about what you can't name/i);
  });
});

describe('a briefing counts what it holds before it cuts the list', () => {
  // total is counted before the slice, and the ranked read this covers is the fallback taken only where their engine wrote no briefing rows
  class ManyWhispers extends MockDataProvider {
    override async getWhispers(): Promise<Whisper[]> {
      return [];
    }

    override async getRankedWhispers(custId: number, limit: number): Promise<Whisper[]> {
      const one = (await super.getRankedWhispers(custId, 1))[0];
      if (!one) return [];
      return Array.from({ length: Math.min(limit, BRIEFING_TOP_N * 4) }, (_, i) => ({
        ...one,
        id: `w${i}`,
        productCategory: `Group ${i}`,
        text: `Line ${i} of what this account holds.`,
      }));
    }
  }

  it('knows the account holds more than the briefing shows', async () => {
    const bundle = await router(new ManyWhispers()).run({ tool: 'GetCustomerBriefing', customer: williams, category: null, scope });
    expect(bundle.whispers).toHaveLength(BRIEFING_TOP_N);
    expect(bundle.total).toBeGreaterThan(BRIEFING_TOP_N);
  });

  // a briefing never pages, and a notice saying the rest are out of reach is read out as "the rest isn't available here", one saying "top 3 of 4" as that line
  it('tells the voice model its top few are the whole answer and to end on the last', async () => {
    const r = await voice(new ManyWhispers())
      .executeToolCall(
        scope,
        {
          sessionId: 's',
          callId: 'c1',
          name: 'GetCustomerBriefing',
          arguments: { customerName: williams.name, asked: 'what should I talk about with Williams Collective' },
        },
        randomUUID(),
      )
      .then((o) => o.result);
    expect(r.partial).toBeTruthy();
    expect(r.partial).toContain('end the answer on the last of them');
    expect(r.partial).not.toMatch(/top \d+ of/i);
    expect(r.partial).not.toContain('NOT in it');
    expect(r.partial).not.toMatch(/nothing further to fetch/i);
    expect(r.partial).not.toMatch(/whispers/i);
  });
});

describe('the portfolio serves every count its own wording says', () => {
  // the assigned book and the answerable one are two numbers, and the spoken line says both
  const wider = { ...scope, assignedCount: 31 };

  it('serves the assigned and answerable counts it reads out', async () => {
    const list = await router(new MockDataProvider()).runPortfolio({ scope: wider, view: 'assignments' });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).portfolio(list);
    expect(answer.spoken).toContain('31');
    const allowed = answer.factualClaims.join(' ');
    for (const n of answer.spoken.match(/\d[\d,]*/g) ?? []) {
      expect(allowed, `${n} is spoken but never served`).toContain(n);
    }
  });
});
