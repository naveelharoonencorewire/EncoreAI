import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { asksAboutMargin, windowFromText } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

describe('margin asked for in a hurry is still margin', () => {
  it('hears the misspellings and gp', () => {
    // margn must not be answered with sales, nor asked back as margin or sales
    expect(asksAboutMargin('margn dynalectric last qtr idk')).toBe(true);
    expect(asksAboutMargin('whats the margen on them')).toBe(true);
    expect(asksAboutMargin('GP last month')).toBe(true);
    expect(asksAboutMargin('what are their sales last quarter')).toBe(false);
    expect(asksAboutMargin('who is the gpo contact')).toBe(false);
  });

  it('reads last qtr as the last quarter from the words', () => {
    // the model's own period does not always say quarter, so the words have to or a single month is served
    expect(windowFromText('margn dynalectric last qtr idk')).toBe('last_quarter');
    expect(windowFromText('sales in the previous quarter')).toBe('last_quarter');
    expect(windowFromText('sales in Q1')).toBeNull();
  });

  it('answers the margin over the period rather than asking margin or sales', async () => {
    class AsksBack extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'clarification_required',
          requiresClarification: true,
          clarificationQuestion: 'Do you want margin or sales?',
          periodWindow: 'last_quarter',
          entities: { ...c.entities, customerName: 'Williams Collective' },
        };
      }
    }
    const llm = new AsksBack();
    const p = pipeline({ llm });
    const r = await p.run('m1', scopeFromToken('dana'), 'margn williams collective last qtr idk', 'c1');
    expect(r.outcome).not.toBe('clarify');
    expect(r.intent).toBe('period_sales');
    expect(r.answer?.written ?? '').toMatch(/margin/i);
  });
});
