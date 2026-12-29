import { describe, it, expect } from 'vitest';
import { asksAMarketFigure } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

describe('a figure published of record', () => {
  it('reads a metal on an exchange or a rate of record, and not a product or a company', () => {
    expect(asksAMarketFigure('What is the latest COMEX copper price per pound?')).toBe(true);
    expect(asksAMarketFigure("What's the current prime rate?")).toBe(true);
    expect(asksAMarketFigure('What is a Siemens 3RT2026?')).toBe(false);
    expect(asksAMarketFigure('What has Eaton announced this year?')).toBe(false);
  });

  it('reads the price of a metal asked the other way round, and not the price of a product made of it', () => {
    expect(asksAMarketFigure('What is the current price of copper?')).toBe(true);
    expect(asksAMarketFigure("what's the price of aluminum right now")).toBe(true);
    expect(asksAMarketFigure('prices of steel this month')).toBe(true);
    expect(asksAMarketFigure('What is the price of copper wire?')).toBe(false);
    expect(asksAMarketFigure('what does the price of copper pipe look like for them')).toBe(false);
  });
});

describe('what is overridden, where nothing is', () => {
  it('says none were overridden first, rather than that the detail is missing', async () => {
    class Overrides extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'price_method',
          unsupportedTopic: 'price_overrides',
          entities: { ...c.entities, customerName: 'Williams Collective' },
          requiresClarification: false,
        } as Classification;
      }
    }
    const data = new MockDataProvider();
    const row = await data.getPriceMethodMix(1);
    data.getPriceMethodMix = async () => (row ? { ...row, overrideSales: 0, overrideCost: 0, overrideItems: 0 } : row);
    const p = pipeline({ classifierLlm: new Overrides(), data });
    const r = await p.run('o1', scopeFromToken('dana'), "What's being overridden for Williams Collective?", 'c1');
    expect(r.answer?.written.split('\n')[0]).toBe('None of their sales over this period were at an overridden price.');
    expect(r.answer?.written).not.toContain("I don't have which individual prices were overridden");
  });
});
