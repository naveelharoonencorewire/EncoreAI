import { describe, it, expect } from 'vitest';
import type { GroupPerformanceList } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { framingLines } from '@nudge/shared';

// asked how one group developed, the closing line must not talk of growth above a figure that fell, nor name two groups when one is shown

function list(view: GroupPerformanceList['view'], change: number, group: string | null): GroupPerformanceList {
  return {
    customer: { custId: 1, name: 'WILLIAMS COLLECTIVE', customerType: 'OEM-Air Handling' },
    view,
    group,
    groups: [
      {
        name: 'Enclosures',
        changeValue: change,
        facts: [
          { key: 'group_sales', label: 'Sales', value: 105829, display: '$105,829' },
          { key: 'group_change', label: 'Change on last year', value: change, display: `$${change.toLocaleString('en-US')}` },
        ],
      },
    ],
    groupCount: 20,
    totals: [],
    asOf: 'February 2026',
    covers: null,
    partial: false,
    window: null,
  } as unknown as GroupPerformanceList;
}

function closing(l: GroupPerformanceList): string {
  const a = new AnswerGenerationService(new FakeLlmProvider()).groupPerformance(l);
  return a.framing ? framingLines(a.framing).join(' ') : '';
}

describe('the closing line follows the figures, not the view', () => {
  it('does not talk about growth above a group that fell', () => {
    expect(closing(list('growth', -25430, 'Enclosures')).toLowerCase()).not.toContain('behind the growth');
  });

  it('says what a falling group needs instead', () => {
    expect(closing(list('growth', -25430, 'Enclosures')).toLowerCase()).toContain('what changed');
  });

  it('leaves a group that really did grow alone', () => {
    expect(closing(list('growth', 25430, 'Enclosures')).toLowerCase()).toContain('growth');
  });

  it('does not name two groups when the answer holds one', () => {
    expect(closing(list('drift', -25430, 'Enclosures')).toLowerCase()).not.toContain('the two that moved');
  });

  it('still names two when the answer is the whole table', () => {
    const whole = {
      ...list('drift', -25430, null),
      groups: [...list('drift', -25430, null).groups, { name: 'Control', changeValue: 900, facts: [] }],
    } as unknown as GroupPerformanceList;
    expect(closing(whole).toLowerCase()).toContain('the two that moved');
  });
});
