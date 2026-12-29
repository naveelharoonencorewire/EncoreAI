import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksAboutMarginChange, PRICE_EVIDENCE_NOTE } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked for current margin against the year before and the category that compressed most, the answer is margin and not sales alone

const ASKED =
  'For VARCO/MAC ELECTRICAL, show current gross margin versus the prior 12 months, identify the category with the biggest margin-rate compression, and distinguish price or cost evidence from speculation.';

// the live classifier can read the long question as period sales
class ReadsPeriodSales extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'period_sales',
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

describe('a margin squeeze is read from the words', () => {
  it('reads compression, erosion and a category margin that fell', () => {
    expect(asksAboutMarginChange(ASKED)).toBe(true);
    expect(asksAboutMarginChange('where is their margin being squeezed')).toBe(true);
    expect(asksAboutMarginChange('which product groups saw margin drop the most')).toBe(true);
  });

  it('leaves a plain margin question to the readings that answer it', () => {
    expect(asksAboutMarginChange('what is their gross margin')).toBe(false);
    expect(asksAboutMarginChange('which categories make the most margin')).toBe(false);
    expect(asksAboutMarginChange('is their margin lower than our average')).toBe(false);
  });
});

describe('the answer', () => {
  it('gives the account margin both years, the groups whose margin fell, and the price evidence apart', async () => {
    const r = await pipeline({ llm: new ReadsPeriodSales() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      ASKED.replace('VARCO/MAC ELECTRICAL', 'Williams Collective'),
      'c1',
    );
    expect(r.tool).toBe('GetProductGroupPerformance');
    // the trace names what answered, where it used to say period_sales over a margin answer
    expect(r.intent).toBe('group_performance');
    const written = r.answer?.written ?? '';
    expect(written).toContain('Gross margin across the account in the last 12 months');
    expect(written).toContain('Gross margin across the account the 12 months before');
    expect(written).toMatch(/Change in margin -\d+\.\d points/);
    expect(written).toContain('### Price evidence');
    expect(written).toContain(PRICE_EVIDENCE_NOTE);
  });

  it('is withheld from a rep the feed hides margin from', async () => {
    const r = await pipeline({ llm: new ReadsPeriodSales() }).run(
      randomUUID(),
      scopeFromToken('priya'),
      ASKED.replace('VARCO/MAC ELECTRICAL', 'Williams Collective'),
      'c1',
    );
    expect(r.answer?.written ?? '').not.toMatch(/Gross margin|Price evidence/);
  });
});
