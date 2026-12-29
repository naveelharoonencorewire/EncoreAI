import { describe, it, expect } from 'vitest';
import { comparedNames } from '@nudge/shared';

describe('a comparison with a period names no account', () => {
  it('finds no name in a whole book question compared to last year', () => {
    expect(comparedNames('Is my business growing or shrinking compared to last year?')).toEqual([]);
    expect(comparedNames('How are my sales compared with the prior year?')).toEqual([]);
    expect(comparedNames('how is the book doing compared against last quarter')).toEqual([]);
  });

  it('still takes the account a comparison opens on', () => {
    expect(comparedNames('How does POWER SOLUTIONS LLC look compared to BYERS INDUSTRIAL SER?')).toEqual(['BYERS INDUSTRIAL SER']);
    expect(comparedNames('compare varco slash mac to je richrds sales n trends')).toEqual(['varco/mac', 'je richrds']);
  });
});
