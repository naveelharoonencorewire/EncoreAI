import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { windowUnderAYear } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the trend is year on year, so a trend question over a window under a year is answered from the sales for that window

const scope = scopeFromToken('dana');

class Reads extends FakeLlmProvider {
  constructor(private readonly as: Partial<Classification>) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, requiresClarification: false, missingRequiredFields: [], clarificationQuestion: null, ...this.as } as Classification;
  }
}

describe('a window under a year in the words', () => {
  it('is read from a count of months, weeks or a quarter, and not from a year', () => {
    expect(windowUnderAYear('had a drop in sales the last 3 months?')).toBe('last_quarter');
    expect(windowUnderAYear('how have they trended over the last six months')).toBe('last_6_months');
    expect(windowUnderAYear('trend over the last quarter')).toBe('last_quarter');
    expect(windowUnderAYear('how have they trended over the last 12 months')).toBeNull();
    expect(windowUnderAYear('are they up or down')).toBeNull();
  });
});

describe('a trend question over a window under a year', () => {
  it('answers the sales for that window and the one before', async () => {
    const named = { intent: 'trend_facts', entities: { customerName: 'Williams Collective' } } as Partial<Classification>;
    const r = await pipeline({ llm: new Reads(named) }).run(
      randomUUID(),
      scope,
      'did williams collective have a drop in sales the last 3 months?',
      'c1',
    );
    expect(r.tool).toBe('GetPeriodSales');
    expect(r.answer?.written ?? '').toMatch(/## Williams Collective/);
    expect(r.answer?.written ?? '').not.toMatch(/Year-over-year change/);
  });

  it('answers each of two accounts over that window', async () => {
    const r = await pipeline({ llm: new Reads({ intent: 'trend_facts' }) }).run(
      randomUUID(),
      scope,
      'which customer between williams collective and hollis partners had a drop in sales the last 3 months?',
      'c2',
    );
    expect(r.tool).toBe('GetPeriodSales');
    expect(r.answer?.written ?? '').toMatch(/## Williams Collective[\s\S]*## Hollis Partners/);
  });

  it('keeps the year-on-year trend when no shorter window is named', async () => {
    const r = await pipeline({ llm: new Reads({ intent: 'trend_facts' }) }).run(
      randomUUID(),
      scope,
      'how are williams collective trending?',
      'c3',
    );
    expect(r.tool).toBe('GetCustomerTrend');
  });
});
