import { describe, it, expect } from 'vitest';
import { windowCovers, periodPhrase } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ValidationService } from '../src/validation/validation.service';
import { buildReturnsFacts } from '../src/data/returns-facts';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked which month "the last month" means, saying it cannot rename a window is a refusal and internal wording both

describe('a window says which dates it covers', () => {
  it('counts back from where their data ends, not from today', () => {
    expect(windowCovers('2026-02-09', 'last_month')).toBe('10 January 2026 to 9 February 2026');
    expect(windowCovers('2026-02-09', 'last_quarter')).toBe('11 November 2025 to 9 February 2026');
  });

  it('reads a rollup with no window as the trailing year', () => {
    expect(windowCovers('2026-02-09', null)).toBe('10 February 2025 to 9 February 2026');
  });

  // annual columns holding 1 April 2025 to 31 March 2026 must not be labelled from 31 March 2025, a day none of the reads include
  it('starts on the first day the read includes, not the day before it', () => {
    expect(windowCovers('2026-03-31', null)).toBe('1 April 2025 to 31 March 2026');
  });

  it('says nothing rather than guessing when the coverage date is missing', () => {
    expect(windowCovers(null, 'last_month')).toBeNull();
    expect(windowCovers('not a date', 'last_month')).toBeNull();
  });

  it('leaves the phrase alone where no dates came back', () => {
    expect(periodPhrase('last_month')).toBe('over the last month');
    expect(periodPhrase('last_month', '9 January 2026 to 9 February 2026')).toBe('over the last month, 9 January 2026 to 9 February 2026');
  });
});

describe('the dates reach the answer a rep is given', () => {
  const answers = (): AnswerGenerationService => new AnswerGenerationService(new FakeLlmProvider());
  const customer = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

  it('heads a windowed returns answer with the dates behind it', async () => {
    const g = await router().runReturns({ customer, scope: scopeFromToken('marcus'), window: 'last_month' });
    expect(g.covers).toBe('31 May 2025 to 30 June 2025');
    expect(answers().returns(g).written).toContain('31 May 2025 to 30 June 2025');
  });

  // the dates are digits, and every digit is checked against what was served
  it('does not read its own dates as an unsupported figure', async () => {
    const g = await router().runReturns({ customer, scope: scopeFromToken('marcus'), window: 'last_month' });
    const v = new ValidationService().validateMetrics(answers().returns(g), g);
    expect(v.violations).toEqual([]);
    expect(v.ok).toBe(true);
  });

  it('keeps them out of what is read aloud, which stays short', async () => {
    const g = await router().runReturns({ customer, scope: scopeFromToken('marcus'), window: 'last_month' });
    const spoken = answers().returns(g).spoken;
    // the label is said, the range is not, so a rep hears the period without hearing two dates read out
    expect(spoken).toContain('over the last month');
    expect(spoken).not.toContain('over the last month, 31 May 2025');
  });

  // the period read sums calendar months off the ledger, so it names the months, since it is no rolling range
  it('names the calendar months on a period answer', async () => {
    const s = await router().runPeriod({ customer, scope: scopeFromToken('marcus'), window: 'last_quarter', byGroup: false });
    expect(s.covers).toBe('April 2025 to June 2025');
    expect(answers().period(s).written).toContain('April 2025 to June 2025');
  });

  // a month the rep named is a different bucket, and serving the most recent one gives June for May
  it('names the month a rep asked for rather than the most recent', async () => {
    const s = await router().runPeriod({
      customer,
      scope: scopeFromToken('marcus'),
      window: 'last_month',
      byGroup: false,
      span: { from: 1, count: 1 },
      spanKind: 'named',
    });
    expect(s.covers).toBe('May 2025');
    // a named period is its own heading, so the words the last month never appear beside it
    expect(answers().period(s).written).toContain('May 2025');
  });
});

// very few accounts have any returns on record, so a zero almost always means an empty feed, seldom a customer who sends nothing back
describe('a returns figure of nought', () => {
  it('says nothing is recorded rather than quoting a zero', () => {
    const [fact] = buildReturnsFacts({ numReturns: 0, valueReturns: 0 });
    expect(fact.display).toBe('None recorded, which is not the same as none sent back');
    expect(fact.value).toBeNull();
  });

  it('tells an empty window apart from an empty feed', () => {
    const [fact] = buildReturnsFacts({ numReturns: 0, valueReturns: 0, recordedOverall: 28 });
    expect(fact.display).toContain('None recorded in this period');
    expect(fact.display).toContain('28');
  });

  it('drops the value line, since nought pounds returned adds nothing to nothing recorded', () => {
    expect(buildReturnsFacts({ numReturns: 0, valueReturns: 0 })).toHaveLength(1);
  });

  it('leaves a real count alone', () => {
    const facts = buildReturnsFacts({ numReturns: 28, valueReturns: 11200 });
    expect(facts[0].display).toBe('28');
    expect(facts[0].value).toBe(28);
    expect(facts).toHaveLength(2);
  });
});
