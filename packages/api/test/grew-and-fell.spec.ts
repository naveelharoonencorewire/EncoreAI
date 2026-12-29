import { describe, it, expect } from 'vitest';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { GROUP_TOP_N } from '../src/data/group-facts';
import { pipeline as buildPipeline, router } from './support/pipeline';

// asked which groups grew and which declined, the five largest moves were all rises and the declines were never named

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());

// more large rises than the cap, and falls too small beside them for ranking on the size of the move alone, though over 1% of sales
class BigRisesSmallFalls extends MockDataProvider {
  override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    const first = (await super.getGroupPerformance(custId))[0];
    if (!first) return [];
    const up = Array.from({ length: GROUP_TOP_N + 2 }, (_, i) => ({
      ...first,
      name: `Riser ${i}`,
      sales: 900_000,
      currentYear: 900_000,
      previousYear: 100_000 + i,
    }));
    const down = Array.from({ length: 3 }, (_, i) => ({
      ...first,
      name: `Faller ${i}`,
      sales: 9_000,
      currentYear: 9_000,
      previousYear: 80_000 + i * 1_000,
    }));
    return [...up, ...down];
  }
}

describe('which groups grew and which fell', () => {
  it('names the largest rises and then the largest falls, the cap each way', async () => {
    const list = await router(new BigRisesSmallFalls()).runGroupPerformance({ customer: williams, scope, view: 'drift' });
    const names = list.groups.map((g) => g.name);
    expect(names.filter((n) => n.startsWith('Riser'))).toHaveLength(GROUP_TOP_N);
    expect(names.filter((n) => n.startsWith('Faller'))).toHaveLength(3);
    expect(names.findIndex((n) => n.startsWith('Faller'))).toBe(GROUP_TOP_N);
    expect(names[GROUP_TOP_N]).toBe('Faller 2');
    expect(list.partial).toBe(true);
  });

  it('labels the two lists on screen and says the largest fall out loud', async () => {
    const list = await router(new BigRisesSmallFalls()).runGroupPerformance({ customer: williams, scope, view: 'drift' });
    const a = answers.groupPerformance(list);
    const lines = a.written.split('\n');
    expect(lines.indexOf('Fell most:')).toBeGreaterThan(lines.indexOf('Grew most:'));
    expect(lines.indexOf('Grew most:')).toBeGreaterThan(-1);
    expect(a.spoken).toContain('The largest fall is Faller 2, down $73,000');
    expect(new ValidationService().validateGroupPerformance(a, list).violations).toEqual([]);
  });

  it('keeps to a count the rep named, each way', async () => {
    const list = await router(new BigRisesSmallFalls()).runGroupPerformance({ customer: williams, scope, view: 'drift', topN: 2 });
    expect(list.groups.map((g) => g.name)).toEqual(['Riser 0', 'Riser 1', 'Faller 2', 'Faller 1']);
  });

  it('leads with the falls at an account that fell, and says its largest rise out loud', async () => {
    // williams is down on the year across its groups, with three small rises and a large fall in Lighting
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'drift' });
    expect((list.groups[0].changeValue ?? 0) < 0).toBe(true);
    const a = answers.groupPerformance(list);
    const lines = a.written.split('\n');
    expect(lines.indexOf('Fell most:')).toBeGreaterThan(-1);
    expect(lines.indexOf('Grew most:')).toBeGreaterThan(lines.indexOf('Fell most:'));
    expect(a.spoken).toContain(`${list.groups[0].name} is down`);
    expect(a.spoken).toContain('The largest rise is Plumbing Supplies, up $80,000');
    expect(new ValidationService().validateGroupPerformance(a, list).violations).toEqual([]);
  });

  it('answers the question in words with both lists', async () => {
    const pipeline = buildPipeline();
    const r = await pipeline.run('d1', scope, 'Which product groups grew and which product groups declined for Williams Collective?', 'd1');
    const written = r.answer?.written ?? '';
    expect(written).toContain('Grew most:');
    expect(written).toContain('Fell most:');
    expect(written).toContain('Lighting');
  });
});
