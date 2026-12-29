import { describe, it, expect } from 'vitest';
import type { CustomerRef } from '@nudge/shared';
import { ITEM_VIEWS, RESEARCH_TOOL } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked for the least bought product, a rep must not be read the top sellers for want of a bottom view

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());

describe('the bottom of the ranking is a view of its own', () => {
  it('is offered alongside top and lapsed', () => {
    expect([...ITEM_VIEWS]).toEqual(['top', 'lapsed', 'smallest']);
  });

  it('ranks from the bottom, not the top', async () => {
    const data = new MockDataProvider();
    const smallest = await data.getSmallestItems(1, 5, 'sales');
    const sales = smallest.map((it) => it.facts.find((f) => f.key === 'item_sales')?.value ?? 0);
    expect([...sales].sort((a, b) => a - b)).toEqual(sales);

    const top = await data.getItems(1, 5, 'sales');
    expect(smallest[0].label).not.toBe(top[0].label);
  });

  it('leaves out the lines they bought none of, so the tail is small orders and not empty rows', async () => {
    const smallest = await new MockDataProvider().getSmallestItems(1, 20, 'sales');
    for (const it of smallest) {
      expect(it.facts.find((f) => f.key === 'item_sales')?.value ?? 0).toBeGreaterThan(0);
    }
  });

  it('follows the metric it was asked to rank by', async () => {
    const byUnits = await new MockDataProvider().getSmallestItems(1, 5, 'units');
    const units = byUnits.map((it) => it.facts.find((f) => f.key === 'item_units')?.value ?? 0);
    expect([...units].sort((a, b) => a - b)).toEqual(units);
  });

  it('says which end of the list it read, since the figures alone cannot tell a rep', async () => {
    const list = await router().runItems({ customer: williams, scope, sort: 'sales', view: 'smallest' });
    expect(list.title).toBe('smallest items by sales');
  });

  it('reads as an opportunity rather than as a loss, which is what separates it from lapsed', async () => {
    const list = await router().runItems({ customer: williams, scope, sort: 'sales', view: 'smallest' });
    const answer = answers.items(list, 'smallest_items');
    // a line they buy a little of is somebody else's volume, and framing it as a loss would be the lapsed answer
    expect(answer.written).not.toContain('stopped');
    expect(JSON.stringify(answer)).toContain('one they buy somewhere else in volume');
  });
});

describe('the spoken path can reach every view the typed path can', () => {
  function service(): RealtimeService {
    const data = new MockDataProvider();
    const cache = new CacheService();
    return new RealtimeService(new EntityResolutionService(data, cache), router(data, cache), answers, new ValidationService());
  }

  function call(args: Record<string, unknown>) {
    return { sessionId: 'v1', callId: 'c1', name: 'GetCustomerItems', arguments: args };
  }

  it('declares the view on the item tool as well as the sort', () => {
    const schema = buildRealtimeToolSchemas().find((s) => s.name === 'GetCustomerItems');
    expect(schema?.parameters.properties.view).toBeDefined();
    expect(schema?.parameters.properties.view?.enum).toEqual([...ITEM_VIEWS]);
  });

  it('reads the bottom of the list when that is what was asked for', async () => {
    const out = await service().executeToolCall(scope, call({ customerName: 'Williams Collective', view: 'smallest' }), 'x1');
    expect(out.result.written).toContain('smallest items');
  });

  it('reads what they stopped buying', async () => {
    // without a view parameter on the spoken tool, a lapsed question is served the best sellers every time
    const out = await service().executeToolCall(scope, call({ customerName: 'Williams Collective', view: 'lapsed' }), 'x2');
    expect(out.result.written).not.toContain('top items');
  });

  it('still defaults to the best sellers when no view is given', async () => {
    const out = await service().executeToolCall(scope, call({ customerName: 'Williams Collective' }), 'x3');
    expect(out.result.written).toContain('top items');
  });

  it('ignores a view it does not know rather than failing the call', async () => {
    const out = await service().executeToolCall(scope, call({ customerName: 'Williams Collective', view: 'sideways' }), 'x4');
    expect(out.result.ok).toBe(true);
    expect(out.result.written).toContain('top items');
  });
});

// the research tool is untouched by any of this, and a view named on the wrong tool must not reach it
describe('the item view stays on the item tool', () => {
  it('is not declared on the published lookup', () => {
    const schema = buildRealtimeToolSchemas().find((s) => s.name === RESEARCH_TOOL);
    expect(schema?.parameters.properties.view).toBeUndefined();
  });
});
