import { describe, expect, it } from 'vitest';
import { spokenTranscriptDisplay } from './transcript-display';

// a sum Live says in words is shown as the figure, and never as the tail of a longer number read on its own
const shown = (said: string) => spokenTranscriptDisplay(said, '');

describe('a spoken sum on screen', () => {
  it('reads a hundred as one hundred', () => {
    expect(shown('Annual sales over the last year were a hundred and thirty-six thousand nine hundred and ninety-seven dollars.')).toBe(
      'Annual sales over the last year were $136,997.00.',
    );
  });

  it('reads a sum with a comma after the thousands', () => {
    expect(shown('Annual sales were one hundred and thirty-six thousand, nine hundred ninety-seven dollars.')).toBe(
      'Annual sales were $136,997.00.',
    );
  });

  it('leaves a sum it cannot read whole in words', () => {
    expect(shown('They spent twelve hundred and fifty dollars.')).toBe('They spent twelve hundred and fifty dollars.');
  });

  it('still reads the sums it read before', () => {
    expect(shown('That was 136,997 dollars, then nine hundred dollars and thirty-seven thousand nine hundred and forty dollars.')).toBe(
      'That was $136,997.00, then $900.00 and $37,940.00.',
    );
  });
});
