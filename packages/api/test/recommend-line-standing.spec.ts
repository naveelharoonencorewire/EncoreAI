import { describe, expect, it } from 'vitest';
import { lineStandingLines } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { lineStandingOf } from '../src/tools/recommendation-tools';
import { router } from './support/pipeline';

// a line the account has no record of buying was pitched as one to win back more of, since nothing told the model where the line stood

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

const row = (name: string, currentYear: number | null, previousYear: number | null): GroupPerformanceRow => ({
  name,
  sales: null,
  costs: null,
  grossProfit: null,
  items: null,
  currentYear,
  previousYear,
});

class StoppedControls extends MockDataProvider {
  async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    return [...(await super.getGroupPerformance(custId)), row('Lighting Controls', 0, 18_400)];
  }
}

describe('where the line asked about stands for the account', () => {
  it('reads bought, stopped and nothing on record from the two years', () => {
    expect(lineStandingOf('Lighting', true, [])).toEqual({ standing: 'bought', stoppedFrom: null });
    expect(lineStandingOf('Lighting Controls', false, [row('Lighting Controls', 0, 18_400)])).toEqual({
      standing: 'stopped',
      stoppedFrom: 18_400,
    });
    expect(lineStandingOf('Lighting Controls', false, [row('Lighting', 400_000, 580_000)])).toEqual({
      standing: 'none',
      stoppedFrom: null,
    });
    expect(lineStandingOf('Lighting Controls', false, [row('lighting controls', null, null)])).toEqual({
      standing: 'none',
      stoppedFrom: null,
    });
    expect(lineStandingOf(null, false, [])).toEqual({ standing: null, stoppedFrom: null });
  });

  it('says nothing new where this year has sales the group list did not mark as bought', () => {
    expect(lineStandingOf('Lighting Controls', false, [row('Lighting Controls', 1_200, 0)])).toEqual({ standing: null, stoppedFrom: null });
  });

  it('tells the model a line with nothing on record is one to add, never one to win back', async () => {
    const bundle = await router().runRecommendation({ customer: williams, scope, groupQuery: 'Lighting Controls', application: null });
    expect(bundle.line).toBe('Lighting Controls');
    expect(bundle.lineBought).toBeNull();
    expect(bundle.lineStanding).toBe('none');
    expect(lineStandingLines(bundle)).toEqual([
      'Their figures record no Lighting Controls bought in the last two years. Present it as a line to add with them, and never as one to win back, grow or buy more of.',
    ]);
  });

  it('serves last year for a line they stopped buying, and tells the model to win it back', async () => {
    const bundle = await router(new StoppedControls()).runRecommendation({
      customer: williams,
      scope,
      groupQuery: 'Lighting Controls',
      application: null,
    });
    expect(bundle.lineStanding).toBe('stopped');
    expect(bundle.facts.map((f) => f.display)).toContain('Lighting Controls: $18,400 last year and none this year');
    expect(lineStandingLines(bundle)).toEqual([
      'They bought Lighting Controls last year, $18,400, and none of it this year. Say so, and present it as a line to win back.',
    ]);
  });

  it('adds nothing for a line they buy, which has its own sentence', async () => {
    const bundle = await router().runRecommendation({ customer: williams, scope, groupQuery: 'Lighting', application: null });
    expect(bundle.lineStanding).toBe('bought');
    expect(lineStandingLines(bundle)).toEqual([]);
  });

  it('reads nothing for a rep without the Revenue feed', async () => {
    const bundle = await router().runRecommendation({
      customer: williams,
      scope: { ...scope, allowedCategories: ['Pricing'] },
      groupQuery: 'Lighting Controls',
      application: null,
    });
    expect(bundle.lineStanding).toBeNull();
    expect(lineStandingLines(bundle)).toEqual([]);
  });
});
