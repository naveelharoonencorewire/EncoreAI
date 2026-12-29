import { describe, expect, it } from 'vitest';
import {
  ROUTED_GROUP_VIEWS,
  ITEM_VIEWS,
  ITEM_SORTS,
  PERIOD_WINDOWS,
  SPOKEN_PORTFOLIO_VIEWS,
  PRODUCT_GROUP_FILTERS,
  RESEARCH_NEEDS,
  REVENUE_FOCUSES,
  SPOKEN_WHISPER_CATEGORIES,
} from '@nudge/shared';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';

// a value the model invents is defaulted, so a view it made up answers a different question in silence

const CLOSED: Record<string, readonly string[]> = {
  category: SPOKEN_WHISPER_CATEGORIES,
  focus: REVENUE_FOCUSES,
  sort: ITEM_SORTS,
  filter: PRODUCT_GROUP_FILTERS,
  period: PERIOD_WINDOWS,
  needs: RESEARCH_NEEDS,
};

const VIEWS: Record<string, readonly string[]> = {
  GetPortfolio: SPOKEN_PORTFOLIO_VIEWS,
  GetProductGroupPerformance: ROUTED_GROUP_VIEWS,
  GetCustomerItems: ITEM_VIEWS,
};

describe('the model is held to the list, not just told about it', () => {
  const schemas = buildRealtimeToolSchemas();

  it('gives every choice parameter an enum', () => {
    const missing: string[] = [];
    for (const s of schemas) {
      for (const [key, param] of Object.entries(s.parameters.properties)) {
        const allowed = key === 'view' ? VIEWS[s.name] : CLOSED[key];
        if (allowed && !(param as { enum?: readonly string[] }).enum) missing.push(`${s.name}.${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('takes the enum from the same list the product validates against', () => {
    for (const s of schemas) {
      for (const [key, param] of Object.entries(s.parameters.properties)) {
        const allowed = key === 'view' ? VIEWS[s.name] : CLOSED[key];
        const declared = (param as { enum?: readonly string[] }).enum;
        if (allowed && declared) expect([...declared], `${s.name}.${key}`).toEqual([...allowed]);
      }
    }
  });

  it('leaves an open parameter open', () => {
    // a customer name, a product group and a starting position are the rep's words or a number, and an enum would be wrong
    const portfolio = schemas.find((s) => s.name === 'GetPortfolio');
    expect((portfolio?.parameters.properties.startAt as { enum?: string[] }).enum).toBeUndefined();
    const items = schemas.find((s) => s.name === 'GetCustomerItems');
    expect((items?.parameters.properties.customerName as { enum?: string[] }).enum).toBeUndefined();
  });

  it('has a view enum wherever a view exists at all', () => {
    for (const s of schemas) {
      if (!('view' in s.parameters.properties)) continue;
      expect(VIEWS[s.name], `${s.name} declares a view with no known list`).toBeDefined();
    }
  });
});
