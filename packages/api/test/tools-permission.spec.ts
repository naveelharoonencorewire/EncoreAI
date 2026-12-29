import { describe, it, expect } from 'vitest';
import type { CustomerRef } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('feed-level stripping happens before the model/cache', () => {
  it('hides a whole category from a user whose feed is off (Priya, no Pricing)', async () => {
    const bundle = await router().run({
      tool: 'GetWhispersByCategory',
      customer: williams,
      category: 'Pricing',
      scope: scopeFromToken('priya'),
    });
    expect(bundle.whispers).toHaveLength(0);
    expect(JSON.stringify(bundle).includes('11.5%')).toBe(false);
  });

  it('shows the category to a user whose feed is on (Dana)', async () => {
    const bundle = await router().run({
      tool: 'GetWhispersByCategory',
      customer: williams,
      category: 'Pricing',
      scope: scopeFromToken('dana'),
    });
    expect(bundle.whispers.length).toBeGreaterThan(0);
    expect(JSON.stringify(bundle).includes('11.5%')).toBe(true);
  });

  it('strips a blocked category out of a ranked briefing too', async () => {
    const bundle = await router().run({
      tool: 'GetCustomerBriefing',
      customer: williams,
      category: null,
      scope: scopeFromToken('priya'),
    });
    expect(bundle.whispers.some((w) => w.category === 'Pricing')).toBe(false);
    expect(JSON.stringify(bundle).includes('11.5%')).toBe(false);
  });
});

describe('a briefing from the precomputed ranking leads with the largest gross profit', () => {
  // their own briefing rows answer a briefing, so the ranking is what a briefing falls back to and the order still has to hold
  it('stays in gross profit order, with their ranking only breaking a tie, when it falls back to the ranking', async () => {
    const data = new MockDataProvider();
    data.getWhispers = async () => [];
    const bundle = await router(data).run({
      tool: 'GetCustomerBriefing',
      customer: williams,
      category: null,
      scope: scopeFromToken('dana'),
    });
    expect(bundle.whispers.length).toBeGreaterThan(1);
    const gp = bundle.whispers.map((w) => w.grossProfitImpact ?? -1);
    expect([...gp].sort((a, b) => b - a)).toEqual(gp);
    const ranks = bundle.whispers.map((w) => w.rank ?? 0);
    expect(ranks).not.toEqual([...ranks].sort((a, b) => a - b));
  });

  it('reports the data coverage date', async () => {
    const bundle = await router().run({
      tool: 'GetCustomerBriefing',
      customer: williams,
      category: null,
      scope: scopeFromToken('dana'),
    });
    expect(bundle.asOf).toBe('June 2025');
  });
});
