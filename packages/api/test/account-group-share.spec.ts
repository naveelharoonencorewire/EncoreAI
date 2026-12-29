import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { analysisNotWorkedOut, asksShareOfAccountSales } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const ASKED =
  'For Williams Collective, which product groups generated the highest sales? Show sales, percentage of account sales, and change from the previous period.';

describe("each product group's share of an account's sales", () => {
  it('is let through to the account, and each group each month is still said plainly', () => {
    expect(analysisNotWorkedOut(ASKED)?.account).toBe('group_share');
    expect(asksShareOfAccountSales(ASKED)).toBe(true);
    expect(analysisNotWorkedOut('For Williams Collective, how much sales came from each product group each month?')?.account).toBeNull();
    expect(asksShareOfAccountSales('what percentage of account sales is on agreement price')).toBe(false);
  });

  it('answers with the share beside each group, the year before and the change, every figure traced', async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), ASKED, randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.answer?.written).not.toContain("I can't work out");
    expect(r.answer?.written).toContain(
      "Plumbing Supplies - Sales $600,000, Share of the account's sales 54.4%, Change on last year $80,000, Change on last year in percent +15.4%, Last year $520,000",
    );
    expect(r.answer?.written).toContain("Tools - Sales $3,200, Share of the account's sales 0.3%");
    expect(r.spans.filter((s) => s.stage === 'validate').every((s) => s.status === 'ok')).toBe(true);
  });

  it('leaves the largest groups as they were when no share is asked', async () => {
    const r = await pipeline().run(
      randomUUID(),
      scopeFromToken('dana'),
      'For Williams Collective, which product groups generated the highest sales?',
      randomUUID(),
    );
    expect(r.answer?.written).toContain('Plumbing Supplies');
    expect(r.answer?.written).not.toContain("Share of the account's sales");
  });
});
