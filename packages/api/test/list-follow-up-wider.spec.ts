import { describe, it, expect } from 'vitest';
import { listFollowUp } from '@nudge/shared';

describe('list follow-ups beyond an ordinal, a filter and dropping the top', () => {
  it('reads "which of those ... less" as narrowing the list to the ones down', () => {
    expect(listFollowUp('Which of those have bought less lighting than last year?')).toEqual({ kind: 'filter', direction: 'down' });
    expect(listFollowUp('which of these bought more this year')).toEqual({ kind: 'filter', direction: 'up' });
  });

  it('reads "the biggest drop" as the first row of a list ranked by drop, and only there', () => {
    const asked = 'For the biggest drop, what lighting did they used to buy?';
    expect(listFollowUp(asked, 'declines')).toEqual({ kind: 'pick', index: 1 });
    expect(listFollowUp(asked, 'stopped')).toEqual({ kind: 'pick', index: 1 });
    expect(listFollowUp(asked, 'largest')).toBeNull();
    expect(listFollowUp('tell me about the biggest one', 'largest')).toEqual({ kind: 'pick', index: 1 });
  });

  it('reads several rows from either end for a comparison', () => {
    expect(listFollowUp('Compare the last two on that list side by side.')).toEqual({ kind: 'several', from: 'last', count: 2 });
    expect(listFollowUp('compare the top three')).toEqual({ kind: 'several', from: 'first', count: 3 });
  });

  it('reads a re-sort as the view ranked that way', () => {
    expect(listFollowUp('Actually, sort them by sales instead.')).toEqual({ kind: 'resort', view: 'largest' });
    expect(listFollowUp('rank them by the drop')).toEqual({ kind: 'resort', view: 'declines' });
    expect(listFollowUp('sort them by gross profit')).toEqual({ kind: 'resort', view: 'largest_gp' });
  });

  it('reads a period on its own as the held list over that period, for the lists that can be cut to one', () => {
    expect(listFollowUp('Only for the last six months.', 'largest')).toEqual({ kind: 'rewindow' });
    expect(listFollowUp('just the last 3 months', 'declines')).toEqual({ kind: 'rewindow' });
    expect(listFollowUp('Only for the last six months.', 'group_leaders')).toBeNull();
  });

  it('leaves questions that are not about the list alone', () => {
    expect(listFollowUp('show me more of those')).toBeNull();
    expect(listFollowUp('What were their sales over the last six months?', 'largest')).toBeNull();
    expect(listFollowUp('What is the biggest drop in their margin?', 'largest')).toBeNull();
    expect(listFollowUp('compare them to last year')).toBeNull();
  });
});
