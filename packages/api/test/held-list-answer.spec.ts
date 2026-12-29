import { describe, it, expect } from 'vitest';
import type { PortfolioEntry } from '@nudge/shared';
import { heldListAnswer } from '../src/answer/portfolio-answer';

const entry: PortfolioEntry = {
  name: 'Hollis Partners',
  facts: [{ key: 'sales', label: 'Sales', value: 1200, display: '$1,200' }],
  rank: 1,
};

describe('a held list read back', () => {
  it('opens the spoken line with the title capitalised', () => {
    expect(heldListAnswer('accounts down this year', [entry], true, 'None.').spoken).toBe(
      'Accounts down this year: Hollis Partners $1,200.',
    );
  });

  it('answers rather than throwing when the title is empty', () => {
    expect(heldListAnswer('', [entry], false, 'None.').spoken).toBe(': Hollis Partners $1,200.');
  });

  it('says the empty line when nothing is held', () => {
    expect(heldListAnswer('accounts down this year', [], true, 'None.').spoken).toBe('None.');
  });
});
