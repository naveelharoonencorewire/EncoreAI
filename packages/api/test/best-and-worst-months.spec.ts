import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { analysisNotWorkedOut } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const ASKED =
  'For Williams Collective, what were the highest and lowest sales months? Show sales amounts and the products contributing most to each month.';

describe("an account's highest and lowest months", () => {
  it('is let through to the account, and a month against the year is still said plainly', () => {
    expect(analysisNotWorkedOut(ASKED)?.account).toBe('best_months');
    expect(
      analysisNotWorkedOut(
        "How much did the highest-selling month contribute to annual sales? Show that month's customer and product-group breakdown alongside the annual total.",
      )?.account,
    ).toBeNull();
  });

  it('leads the month series with the highest and lowest month, and says the products behind them are not shown', async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), ASKED, randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetPeriodSales');
    expect(r.answer?.written).not.toContain("I can't work out");
    expect(r.answer?.written).toContain(
      "Williams Collective's highest month was September 2024 at $96,000, and the lowest was December 2024 at $84,000.",
    );
    expect(r.answer?.written).toContain("I can't yet break a month down by product, so the products behind each month aren't shown.");
    expect(r.spans.filter((s) => s.stage === 'validate').every((s) => s.status === 'ok')).toBe(true);
  });
});
