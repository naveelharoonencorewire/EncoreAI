import { describe, it, expect } from 'vitest';
import { riskLines } from '@nudge/shared';
import { noneNotZero, servedText } from '../src/data/whisper-period';

const ZERO =
  'Of the 123 different items purchased over the last two years, 0 were purchased frequently, accounting for 0% of their total purchases.';

describe('none bought frequently, said as none', () => {
  it('reads as none rather than a zero and a zero percent', () => {
    expect(noneNotZero(ZERO)).toBe('Of the 123 different items purchased over the last two years, none were purchased frequently.');
    expect(servedText(999, ZERO)).toContain('none were purchased frequently');
  });

  it('leaves a count above zero as it is', () => {
    const some =
      'Of 2616 different items purchased over the last two years, 356 were purchased frequently, accounting for 47% of total purchases.';
    expect(noneNotZero(some)).toBe(some);
  });

  it('still raises the no repeat buying risk off the reworded line', () => {
    expect(riskLines([noneNotZero(ZERO)]).lines.some((l) => l.startsWith('No repeat buying'))).toBe(true);
  });
});

describe('the rest of their sentence, once none are frequent', () => {
  const WHOLE =
    'Of the 5 different items purchased over the last two years, 0 were purchased frequently, accounting for 0% of their total purchases. The remaining 5 items were purchased less than once a quarter, and make up 100% of their total purchases.';

  it('says all of them rather than the remaining ones', () => {
    expect(servedText(704, WHOLE)).toBe(
      'Of the 5 different items purchased over the last two years, none were purchased frequently: all 5 were purchased less than once a quarter.',
    );
  });

  it('keeps the remaining items when some were frequent', () => {
    const some =
      'Of the 1801 different items purchased over the last two years, 77 were purchased frequently, accounting for 44% of their total purchases. The remaining 1724 items were purchased less than once a quarter, and make up 56% of their total purchases.';
    expect(servedText(704, some)).toBe(some);
  });

  it('says 1 was, not 1 were', () => {
    const one =
      'Of the 66 different items purchased over the last two years, 1 were purchased frequently, accounting for 30% of their total purchases.';
    expect(servedText(704, one)).toBe(
      'Of the 66 different items purchased over the last two years, 1 was purchased frequently, accounting for 30% of their total purchases.',
    );
  });

  it('says the remaining 1 item was, not 1 items were', () => {
    const one =
      'Of the 4 different items purchased over the last two years, 3 were purchased frequently, accounting for 64% of their total purchases. The remaining 1 items were purchased less than once a quarter, and make up 36% of their total purchases.';
    expect(servedText(704, one)).toBe(
      'Of the 4 different items purchased over the last two years, 3 were purchased frequently, accounting for 64% of their total purchases. The remaining 1 item was purchased less than once a quarter, and makes up 36% of their total purchases.',
    );
  });
});

describe('active in, not active accounts for', () => {
  const LINE = 'Average customers typically buy 35 items. They have been active accounts for 4 of the last 8 quarters.';

  it('reads as active in that many quarters', () => {
    expect(servedText(705, LINE)).toContain('They have been active in 4 of the last 8 quarters.');
  });

  it('still raises the patchy buying risk off the reworded line', () => {
    expect(riskLines([servedText(705, LINE)]).lines.some((l) => l.startsWith('Patchy buying'))).toBe(true);
  });
});
