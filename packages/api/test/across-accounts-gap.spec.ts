import { describe, it, expect } from 'vitest';
import { gapCaveat, PORTFOLIO_VIEWS, TOPIC_GAPS } from '@nudge/shared';

describe('the whole book refusal names what is held rather than one thing that is not', () => {
  it('does not say accounts ranked inside a product group are missing, since that view exists', () => {
    // the sentence refuses many unrelated questions, so it must at least be true of the view it names
    expect(gapCaveat('across_accounts')).not.toContain('ranked inside one product group');
  });

  it('offers the rankings the book actually holds', () => {
    const said = gapCaveat('across_accounts');
    expect(said).toContain('largest accounts');
    expect(said).toContain('falling most');
    expect(said).toContain('most opportunity');
    expect(said).toContain('largest in a product group');
    // each ranking it offers is a view the portfolio tool serves, so the sentence goes stale loudly if one is removed
    for (const view of ['largest', 'declines', 'opportunity', 'group_leaders'] as const) expect(PORTFOLIO_VIEWS).toContain(view);
  });

  it('reads as one plain spoken sentence pair', () => {
    expect(TOPIC_GAPS.across_accounts.asked).not.toMatch(/product group/);
    expect(gapCaveat('across_accounts')).toMatch(/^I don't have that across your accounts/);
  });
});
