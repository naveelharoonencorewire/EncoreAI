import { describe, expect, it } from 'vitest';
import { check } from '../eval/routing-check';
import { ROUTING } from '../eval/routing-cases';

const quarter = ROUTING.find((c) => c.id === 'period-last-quarter')!;

describe('routing evaluation period checks', () => {
  it('accepts the canonical period field used by the pipeline', () => {
    expect(check(quarter, { intent: 'period_sales', entities: { period: 'last_quarter' } })).toEqual([]);
    expect(check(quarter, { intent: 'period_sales', periodWindow: 'last_quarter' })).toEqual([]);
  });

  it('does not hide an incorrect primary window behind a correct entity field', () => {
    expect(check(quarter, { intent: 'period_sales', periodWindow: 'last_month', entities: { period: 'last_quarter' } })).toEqual([
      'periodWindow last_month != last_quarter',
    ]);
  });

  it('still rejects a missing or unsupported period', () => {
    for (const period of [undefined, 'made_up_period'])
      expect(check(quarter, { intent: 'period_sales', entities: { period } })).toHaveLength(1);
  });
});

// research or a briefing on the company named both answer about it, and only a reading that carries the earlier account fails
describe('routing evaluation with two readings that answer the same', () => {
  const mercury = ROUTING.find((c) => c.id === 'earlier-ignored-for-research')!;

  it('passes research and a briefing on the company named', () => {
    expect(check(mercury, { intent: 'research', entities: { customerName: null } })).toEqual([]);
    expect(check(mercury, { intent: 'customer_briefing', entities: { customerName: 'Mercury Marine' } })).toEqual([]);
  });

  it('fails a briefing on the account in play, one naming nobody, and any other intent', () => {
    expect(check(mercury, { intent: 'customer_briefing', entities: { customerName: 'I-AUTOMATION' } })).toHaveLength(1);
    expect(check(mercury, { intent: 'customer_briefing', entities: { customerName: null } })).toHaveLength(1);
    expect(check(mercury, { intent: 'pricing_risk', entities: { customerName: 'Mercury Marine' } })).toHaveLength(1);
  });
});
