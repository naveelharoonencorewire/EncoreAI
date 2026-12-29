import { describe, expect, it } from 'vitest';
import { GROUP_VIEWS, isGroupView } from '@nudge/shared';
import type { GroupPerformance, GroupPerformanceList } from '@nudge/shared';
import { sortForView } from '../src/data/group-facts';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ValidationService } from '../src/validation/validation.service';

// drift is not grow or shrink, it just means it drifted, and it is read at a product line level

function group(name: string, sales: number, changeValue: number | null): GroupPerformance {
  return { name, facts: [], sales, changeValue };
}

describe('drift is movement, in either direction', () => {
  it('is a view of its own', () => {
    expect(isGroupView('drift')).toBe(true);
    expect(GROUP_VIEWS).toContain('drift');
  });

  it('ranks the risers by how far they rose, then the fallers by how far they fell', () => {
    const ranked = sortForView([group('Wire', 90, 8_100), group('Enclosures', 500, -41_200), group('Lighting', 300, 33_900)], 'drift');
    expect(ranked.map((g) => g.name)).toEqual(['Lighting', 'Wire', 'Enclosures']);
  });

  it('is not the decline view wearing another name', () => {
    const rows = [group('Up', 100, 50_000), group('Down', 100, -10_000)];
    expect(sortForView(rows, 'drift').map((g) => g.name)).toEqual(['Up', 'Down']);
    expect(sortForView(rows, 'decline').map((g) => g.name)).toEqual(['Down']);
  });

  it('drops a group that did not move at all', () => {
    const ranked = sortForView([group('Still', 100, 0), group('Moved', 100, -5)], 'drift');
    expect(ranked.map((g) => g.name)).toEqual(['Moved']);
  });

  it('drops a group with nothing to compare against', () => {
    expect(sortForView([group('New', 100, null)], 'drift')).toEqual([]);
  });
});

describe('a fall is heard as a fall', () => {
  const answers = new AnswerGenerationService(new FakeLlmProvider());

  function list(changeValue: number, view: GroupPerformanceList['view'] = 'drift'): GroupPerformanceList {
    const sign = changeValue < 0 ? '-' : '';
    return {
      customer: { custId: 1, name: 'ACME', customerType: null },
      view,
      groups: [
        {
          name: 'Enclosures',
          facts: [
            {
              key: 'group_change',
              label: 'Change on last year',
              value: changeValue,
              display: `${sign}$${Math.abs(changeValue).toLocaleString('en-US')}`,
            },
          ],
          sales: 180_000,
          changeValue,
        },
      ],
      groupCount: 6,
      totals: [],
      asOf: '2026-02-09',
      partial: false,
    };
  }

  it('says down rather than reading a minus sign out', () => {
    // the view carries no direction, so without this a fall is spoken as "Enclosures is minus forty one thousand"
    const spoken = answers.groupPerformance(list(-41_200)).spoken;
    expect(spoken).toContain('Enclosures is down $41,200');
    expect(spoken).not.toContain('-$');
  });

  it('says down once in the decline view, where the verb already carries the fall', () => {
    const l = list(-41_200, 'decline');
    const a = answers.groupPerformance(l);
    expect(a.spoken).toContain('Enclosures is down $41,200');
    expect(a.spoken).not.toContain('-$');
    expect(a.written).toContain('-$41,200');
    expect(new ValidationService().validateGroupPerformance(a, l).violations).toEqual([]);
  });

  it('says up for a riser', () => {
    expect(answers.groupPerformance(list(33_900)).spoken).toContain('Enclosures is up $33,900');
  });

  it('keeps the sign on screen, where it is read rather than heard', () => {
    expect(answers.groupPerformance(list(-41_200)).written).toContain('-$41,200');
  });

  it('still passes validation with the sign taken off', () => {
    const l = list(-41_200);
    const a = answers.groupPerformance(l);
    expect(new ValidationService().validateGroupPerformance(a, l).violations).toEqual([]);
  });
});

describe('the direction reaches the figures the model speaks from', () => {
  const answers = new AnswerGenerationService(new FakeLlmProvider());

  function list(changeValue: number): GroupPerformanceList {
    const sign = changeValue < 0 ? '-' : '';
    return {
      customer: { custId: 1, name: 'ACME', customerType: null },
      view: 'drift',
      groups: [
        {
          name: 'HMI',
          facts: [
            {
              key: 'group_change',
              label: 'Change on last year',
              value: changeValue,
              display: `${sign}$${Math.abs(changeValue).toLocaleString('en-US')}`,
            },
          ],
          sales: 190_180,
          changeValue,
        },
      ],
      groupCount: 6,
      totals: [],
      asOf: '2026-02-09',
      partial: false,
    };
  }

  it('serves a fall as down rather than as a minus sign', () => {
    // on voice the model re-voices from these, so a direction that lives only in the spoken sentence never reaches the rep
    const claims = answers.groupPerformance(list(-30_512)).factualClaims.join(' | ');
    expect(claims).toContain('HMI is down $30,512 on last year');
    expect(claims).not.toContain('-$30,512');
  });

  it('serves a rise as up', () => {
    expect(answers.groupPerformance(list(21_746)).factualClaims.join(' | ')).toContain('HMI is up $21,746 on last year');
  });

  // on voice a label like "WIRE Change on last year" comes back as "WIRE, with WIRE Change on last year"
  it('serves a growth or decline list the same way, since those are movements too', () => {
    expect(answers.groupPerformance({ ...list(-30_512), view: 'decline' as const }).factualClaims.join(' | ')).toContain(
      'HMI is down $30,512 on last year',
    );
    expect(answers.groupPerformance({ ...list(21_746), view: 'growth' as const }).factualClaims.join(' | ')).toContain(
      'HMI is up $21,746 on last year',
    );
  });

  it('leaves a size list labelled the way it was', () => {
    const l = { ...list(-30_512), view: 'size' as const };
    expect(answers.groupPerformance(l).factualClaims.join(' | ')).toContain('HMI Change on last year: -$30,512');
  });
});
