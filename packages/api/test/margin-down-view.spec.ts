import { describe, it, expect } from 'vitest';
import { asksGrowingAtLowerMargin } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const ASKED =
  'Which account improved sales but worsened gross margin year over year? Give the strongest example with exact periods, sales and margin evidence, and one caveat.';

describe('which accounts grew at a lower margin is read from the words', () => {
  it('hears it either way round and not a question about one account', () => {
    expect(asksGrowingAtLowerMargin(ASKED)).toBe(true);
    expect(asksGrowingAtLowerMargin('which customers have margin down but sales up')).toBe(true);
    expect(asksGrowingAtLowerMargin('did Williams Collective grow while their margin fell')).toBe(false);
    expect(asksGrowingAtLowerMargin('which accounts are growing')).toBe(false);
  });
});

describe('the accounts selling more at a lower margin are ranked across the book', () => {
  it('lists them with both years of sales and margin', async () => {
    // asked across the rep's own accounts, this must not be asked which customer
    const r = await pipeline().run('g1', scopeFromToken('dana'), ASKED, 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').toContain('## accounts selling more at a lower margin');
    expect(r.answer?.written ?? '').toMatch(/Gross margin in the last 12 months \d+\.\d%, Gross margin the year before \d+\.\d%/);
  });

  it('follows the Pricing feed, since every margin is gated to it', async () => {
    const r = await pipeline().run('g2', scopeFromToken('priya'), ASKED, 'c1');
    expect(r.answer?.written ?? '').toContain('Pricing feed');
    expect(r.answer?.written ?? '').not.toContain('Gross margin');
  });
});
