import { describe, it, expect } from 'vitest';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// "what were their lighting sales in the last 2 months" must not give the account total across every group with lighting nowhere in it

const answers = (): AnswerGenerationService => new AnswerGenerationService(new FakeLlmProvider());
const customer = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

// lighting is the second group by size in the fixture, so leading with it cannot happen by accident of the sort
describe('a group named beside a period', () => {
  it('returns that group and not the biggest one', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_quarter',
      byGroup: false,
      groupQuery: 'lighting',
    });
    expect(s.group).toBe('Lighting');
    expect(s.groups).toHaveLength(1);
    expect(s.groups[0].name).toBe('Lighting');
  });

  it('sums the group over the period asked for', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_quarter',
      byGroup: false,
      groupQuery: 'lighting',
    });
    // the three most recent buckets of the lighting row, 32,000 plus 31,000 plus 33,000
    expect(s.groups[0].facts[0].display).toBe('$96,000');
  });

  it('leads the answer with the group and says what the total is', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_quarter',
      byGroup: false,
      groupQuery: 'lighting',
    });
    const written = answers().period(s).written;
    const rows = written.split('\n').filter((r) => r.startsWith('- '));
    expect(rows[0]).toContain('Lighting');
    // the account figure is still there, relabelled so it cannot be read as the answer to the question asked
    expect(written).toContain('Sales across all groups in');
    expect(written).not.toMatch(/^- Sales in /m);
  });

  it('names the group in the heading', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_quarter',
      byGroup: false,
      groupQuery: 'lighting',
    });
    expect(answers().period(s).written.split('\n')[0]).toContain('Lighting');
  });

  it('narrows a named month the same way it narrows a window', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_month',
      byGroup: false,
      span: { from: 1, count: 1 },
      spanKind: 'named',
      groupQuery: 'lighting',
    });
    // bucket one of the lighting row on its own
    expect(s.groups[0].facts[0].display).toBe('$31,000');
    expect(s.groups[0].facts[0].label).toBe('Sales in May 2025');
  });

  // asked about lighting, an account that buys none of it must not be shown Plumbing Supplies as though that were the answer
  it('does not put the biggest group up as the one that was asked for', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_quarter',
      byGroup: false,
      groupQuery: 'switchgear',
    });
    expect(s.groups).toHaveLength(0);
    // the account total is still served, and nothing claims to be the group the rep named
    expect(answers().period(s).written).not.toContain('Plumbing Supplies');
  });

  // tools is a group the distributor sells and this account has no monthly rows for, so it proves the empty case, with the name present
  it('says an account bought none of a group the distributor does sell', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_quarter',
      byGroup: false,
      groupQuery: 'tools',
    });
    expect(s.group).toBe('Tools');
    expect(s.groups).toHaveLength(0);
    const written = answers().period(s).written;
    expect(written).toContain('bought no Tools');
    expect(written).toContain('The account total is below');
    // the account figure is still there, so the rep is not left with a refusal
    expect(written).toContain('Sales across all groups in');
  });

  it('leaves an unnarrowed period answer leading with the account', async () => {
    const s = await router().runPeriod({ customer, scope: scopeFromToken('marcus'), window: 'last_quarter', byGroup: true });
    expect(s.group).toBeNull();
    const rows = answers()
      .period(s)
      .written.split('\n')
      .filter((r) => r.startsWith('- '));
    expect(rows[0]).toContain('Sales in the last quarter');
  });
});
