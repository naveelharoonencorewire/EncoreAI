import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallResult } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the spoken path carries the window to the item ranking as the typed one does, or "last month" is answered with the year

function service(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

function items(period?: string, extra: Record<string, string> = {}): Promise<RealtimeToolCallResult> {
  const args = { customerName: 'Williams Collective', ...(period ? { period } : {}), ...extra };
  return service()
    .executeToolCall(scopeFromToken('dana'), { sessionId: 's', callId: 'c1', name: 'GetCustomerItems', arguments: args }, randomUUID())
    .then((r) => r.result);
}

// the first line the rep hears, which is the top of the ranking
function firstSpoken(r: RealtimeToolCallResult): string {
  return r.spoken.split(': ').slice(1).join(': ').split('.')[0];
}

describe('a spoken item ranking honours the period the rep asked for', () => {
  it('offers period on the tool the model can reach', () => {
    const schema = buildRealtimeToolSchemas().find((t) => t.name === 'GetCustomerItems');
    expect(schema?.parameters.properties.period).toBeDefined();
  });

  it('answers last month from the window, not from the annual rollup', async () => {
    const month = await items('last_month');
    const annual = await items();
    expect(month.outcome).toBe('answered');
    expect(month.written).toContain('last month');
    expect(annual.written).not.toContain('last month');
    expect(month.figures).not.toEqual(annual.figures);
  });

  it('keeps two windows apart', async () => {
    const month = await items('last_month');
    const quarter = await items('last_quarter');
    expect(month.figures).not.toEqual(quarter.figures);
  });
});

describe('a period ranking honours the sort and the view as well', () => {
  // a ledger query ordered by sales whatever was asked puts the line with 22 units ahead of the one with 400 on a by-units question
  it('ranks by the asked-for metric over the window, with that metric leading each line', async () => {
    const bySales = await items('last_month', { sort: 'sales' });
    const byUnits = await items('last_month', { sort: 'units' });
    const byOrders = await items('last_month', { sort: 'orders' });
    expect(firstSpoken(bySales)).toContain('Plumbing Supplies');
    expect(firstSpoken(byUnits)).toContain('Lighting');
    expect(firstSpoken(byOrders)).toContain('Power Generation');
    expect(firstSpoken(byUnits)).toContain('400');
    expect(firstSpoken(byOrders)).toContain('15');
  });

  it('says which metric and which window the ranking is over', async () => {
    const byUnits = await items('last_month', { sort: 'units' });
    expect(byUnits.written).toContain('top items by units in the last month');
  });

  it('answers smallest over the window rather than the year', async () => {
    const smallest = await items('last_month', { view: 'smallest' });
    const annual = await items(undefined, { view: 'smallest' });
    expect(smallest.written).toContain('smallest items by sales in the last month');
    expect(firstSpoken(smallest)).toContain('Power Generation');
    expect(annual.written).not.toContain('last month');
    expect(smallest.figures).not.toEqual(annual.figures);
  });

  it('ranks smallest by the asked-for metric too', async () => {
    const byUnits = await items('last_month', { view: 'smallest', sort: 'units' });
    expect(firstSpoken(byUnits)).toContain('Power Generation');
    const byOrders = await items('last_month', { view: 'smallest', sort: 'orders' });
    expect(firstSpoken(byOrders)).toContain('Lighting');
  });
});
