import { describe, expect, it } from 'vitest';
import { ValidationService } from '../src/validation/validation.service';
import type { AccountMetrics, GeneratedAnswer } from '@nudge/shared';

// asked for returns over the last two months, the period stays on the answer, so the validator does not read the 2 as an invented figure

function group(said: string | null): AccountMetrics {
  return {
    customer: { custId: 1, name: 'AMADA MARVEL INC' },
    source: 'WebOpsRtn',
    facts: [{ label: 'Returns', value: 4, display: 'Returns: 4' }],
    asOf: 'February 2026',
    covers: '11 December 2025 to 9 February 2026',
    said,
    partial: false,
    window: null,
  } as unknown as AccountMetrics;
}

const answer = (text: string): GeneratedAnswer => ({ spoken: text, written: text, factualClaims: [], suggestedTalkingPoints: [] });

describe('the period a rep asked for is a label and not a figure', () => {
  it('accepts the count of months in the label the answer was given', () => {
    const said = 'the last 2 months';
    const v = new ValidationService().validateMetrics(answer(`AMADA MARVEL INC, Returns: 4 over ${said}.`), group(said));
    expect(v.violations).toEqual([]);
    expect(v.ok).toBe(true);
  });

  // the guard itself has to keep working, or this would be a hole and no fix
  it('still rejects a figure that came from nowhere', () => {
    const v = new ValidationService().validateMetrics(
      answer('AMADA MARVEL INC, Returns: 4 over the last 2 months, worth $9,912.'),
      group('the last 2 months'),
    );
    expect(v.violations.some((x) => x.includes('9,912') || x.includes('9912'))).toBe(true);
  });

  it('is unchanged when no period was named', () => {
    const v = new ValidationService().validateMetrics(answer('AMADA MARVEL INC, Returns: 4.'), group(null));
    expect(v.ok).toBe(true);
  });
});
