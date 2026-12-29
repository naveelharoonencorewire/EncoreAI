import { describe, it, expect } from 'vitest';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// an empty side of the grew and fell list is said out, and a list kept whole because nothing reached 1% of their sales says so

const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());
const row = (name: string, now: number, before: number): GroupPerformanceRow => ({
  name,
  sales: now,
  costs: null,
  grossProfit: null,
  items: null,
  currentYear: now,
  previousYear: before,
});

class Rows extends MockDataProvider {
  constructor(private readonly rows: GroupPerformanceRow[]) {
    super();
  }
  override async getGroupPerformance(): Promise<GroupPerformanceRow[]> {
    return this.rows;
  }
}

async function drift(name: string, rows: GroupPerformanceRow[]) {
  const customer = { custId: 1, name, customerType: 'Contractor' as string | null };
  const list = await router(new Rows(rows)).runGroupPerformance({ customer, scope, view: 'drift' });
  const answer = answers.groupPerformance(list);
  return { list, answer, violations: new ValidationService().validateGroupPerformance(answer, list).violations };
}

describe('a grew and fell list with one side empty', () => {
  // the drives fall is 0.6% of their sales, under the floor, so only rises are left
  const rises = [
    row('Control', 1_500_000, 1_300_000),
    row('PLC', 1_000_000, 850_000),
    row('Power', 800_000, 700_000),
    row('Circuit Breakers', 500_000, 420_000),
    row('Drives', 1_017_001, 1_047_812),
  ];

  it('says no group fell by 1% of their sales, written and spoken', async () => {
    const { answer, violations } = await drift('WATERTRONICS', rises);
    expect(answer.written).not.toContain('Fell most:');
    expect(answer.written).toContain('No product group fell by 1% of their sales or more.');
    expect(answer.spoken).toContain('No product group fell by 1% of their sales or more.');
    expect(violations).toEqual([]);
  });

  it('says no group grew by 1% of their sales when only falls are left', async () => {
    const falls = [row('Control', 1_300_000, 1_500_000), row('PLC', 850_000, 1_000_000), row('Drives', 1_047_812, 1_017_001)];
    const { answer, violations } = await drift('WATERTRONICS', falls);
    expect(answer.written).toContain('No product group grew by 1% of their sales or more.');
    expect(answer.spoken).toContain('No product group grew by 1% of their sales or more.');
    expect(violations).toEqual([]);
  });

  it('says neither when both sides have a group', async () => {
    const { answer } = await drift('WATERTRONICS', [...rises, row('Lighting', 300_000, 500_000)]);
    expect(answer.written).toContain('Fell most:');
    expect(`${answer.written} ${answer.spoken}`).not.toMatch(/No product group (?:fell|grew|moved) by 1%/);
  });
});

describe('a grew and fell list where nothing moved by 1% of their sales', () => {
  it('keeps the one group and opens with the rule and the largest move', async () => {
    const { list, answer, violations } = await drift('MERCURY MARINE', [row('Wire Management', 136_997, 137_940)]);
    expect(list.groups.map((g) => g.name)).toEqual(['Wire Management']);
    const said = 'No product group moved by 1% of their sales or more. The largest move was Wire Management, down $943 (0.7%).';
    expect(answer.written).toContain(said);
    expect(answer.spoken).toContain(said);
    expect(answer.written).toContain('- Wire Management');
    expect(`${answer.written} ${answer.spoken}`).not.toMatch(/No product group (?:fell|grew) by 1%/);
    expect(violations).toEqual([]);
  });

  it('names the largest move whichever side it is on', async () => {
    const rows = [row('Tools', 100_000, 98_800), row('Lighting', 100_000, 99_100), row('Drives', 100_000, 101_500)];
    const { answer, violations } = await drift('MERCURY MARINE', rows);
    expect(answer.written).toContain('The largest move was Drives, down $1,500 (0.5%).');
    expect(violations).toEqual([]);
  });
});
