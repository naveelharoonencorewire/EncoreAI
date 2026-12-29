import { describe, it, expect } from 'vitest';
import { ladderSpan, ladderSplitsAsked, ladderWindowsAsked } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const LISTED = 'What were my sales to Whitten Solutions in the last month/quarter/six months/ytd/year/two years?';

describe('the windows named in the words', () => {
  it('reads every window of a listed run of them', () => {
    expect(ladderWindowsAsked(LISTED)).toEqual(['month', 'quarter', 'six_months', 'ytd', 'year', 'two_years']);
  });

  it('leaves one or two periods to the period answer', () => {
    expect(ladderWindowsAsked('What were their sales last month?')).toEqual([]);
    expect(ladderWindowsAsked('Is my business growing year over year, the last 12 months against the 12 months before?')).toEqual([]);
  });
});

describe('the dates each window covers, cut the way the ledger read cuts them', () => {
  it('names calendar months, the year from 1 January, and 365 and 730 days back', () => {
    expect(ladderSpan('month', '2025-06-30')).toBe('June 2025');
    expect(ladderSpan('quarter', '2025-06-30')).toBe('1 April 2025 to 30 June 2025');
    // the last three months, never a quarter to date that would be April alone and repeat the month
    expect(ladderSpan('quarter', '2026-04-30')).toBe('1 February 2026 to 30 April 2026');
    expect(ladderSpan('quarter', '2026-01-31')).toBe('1 November 2025 to 31 January 2026');
    expect(ladderSpan('six_months', '2025-06-30')).toBe('1 January 2025 to 30 June 2025');
    expect(ladderSpan('six_months', '2025-03-31')).toBe('1 October 2024 to 31 March 2025');
    expect(ladderSpan('ytd', '2025-06-30')).toBe('1 January 2025 to 30 June 2025');
    expect(ladderSpan('year', '2025-06-30')).toBe('1 July 2024 to 30 June 2025');
    expect(ladderSpan('two_years', '2025-06-30')).toBe('2 July 2023 to 30 June 2025');
  });
});

describe('a ladder answered', () => {
  const data = new MockDataProvider();
  const tools = router(data);
  const answers = new AnswerGenerationService(new FakeLlmProvider());
  const scope = scopeFromToken('dana');

  it('gives one line a window for one account, each with its dates, and passes validation', async () => {
    const customer = { custId: scope.custIds[0], name: 'Williams Collective', customerType: null };
    const ladder = await tools.runPeriodLadder({ scope, customer, windows: ladderWindowsAsked(LISTED), measures: ['sales'] });
    const a = answers.ladder(ladder);
    expect(a.written).toContain('Sales over the last month, June 2025:');
    expect(a.written).toContain('Sales over the last two years, 2 July 2023 to 30 June 2025:');
    expect(new ValidationService().validateMetrics(a, ladder).ok).toBe(true);
  });

  it('lays several items out as a grid, best first as handed in, and passes validation', async () => {
    const ladder = await tools.runPeriodLadder({
      scope,
      customer: null,
      windows: ['month', 'year'],
      measures: ['units'],
      itemCodes: ['B-2', 'A-1'],
    });
    const a = answers.ladder(ladder);
    const rows = a.written.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Item'));
    expect(rows.map((r) => r.split(' | ')[0])).toEqual(['| B-2', '| A-1']);
    expect(a.written).toContain('Dates covered: last month June 2025; 12 months 1 July 2024 to 30 June 2025.');
    expect(new ValidationService().validateFacts(a, ladder.facts, ladder.asOf, null).ok).toBe(true);
  });
});

describe('the windows split by product group and by sku', () => {
  const ASKED = `${LISTED.replace('?', '')}? Both sales in total and sales by product group, down to sales by sku.`;

  it('reads a split by group and a split by item off the words, and neither off a total', () => {
    expect(ladderSplitsAsked(ASKED)).toEqual(['group', 'item']);
    expect(ladderSplitsAsked('What were their sales by product line over the last month/quarter/year?')).toEqual(['group']);
    expect(ladderSplitsAsked(LISTED)).toEqual([]);
  });

  it('lays out the total, then a table of groups and a table of items, the dates said once, and passes validation', async () => {
    const data = new MockDataProvider();
    const tools = router(data);
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    const scope = scopeFromToken('dana');
    const customer = { custId: scope.custIds[0], name: 'Williams Collective', customerType: null };
    const windows = ladderWindowsAsked(ASKED);
    const [whole, groups, items] = await Promise.all([
      tools.runPeriodLadder({ scope, customer, windows, measures: ['sales'] }),
      tools.runPeriodLadder({ scope, customer, windows, measures: ['sales'], by: 'group' }),
      tools.runPeriodLadder({ scope, customer, windows, measures: ['sales'], by: 'item' }),
    ]);
    const splits = [
      { metrics: groups, by: 'group' as const },
      { metrics: items, by: 'item' as const },
    ];
    const { answer: a, onScreen } = answers.ladderSplit(whole, splits);
    expect(onScreen).toBeNull();
    expect(a.written).toContain('## Williams Collective - sales of each product group by period');
    expect(a.written).toContain('| Product group | Last month |');
    expect(a.written).toContain('| Plumbing Supplies | ');
    expect(a.written).toContain('## Williams Collective - sales of each item by period');
    expect(a.written).toContain('| Plumbing Supplies (PLM-1042) | ');
    expect(a.written.match(/Dates covered:/g)?.length).toBe(1);
    expect(a.spoken).toMatch(/The split by product group and by item is on your screen\.$/);
    const all = { ...whole, facts: [whole, groups, items].flatMap((m) => m.facts) };
    expect(new ValidationService().validateMetrics(a, all).ok).toBe(true);

    // spoken, the tables cannot be read out and the written form never reaches the screen, so they travel apart and are shown under the reply
    const said = answers.ladderSplit(whole, splits, true);
    expect(said.answer.written).not.toContain('| Product group |');
    expect(said.onScreen).toContain('| Product group | Last month |');
    expect(said.onScreen).toContain('| Plumbing Supplies (PLM-1042) | ');
    expect(said.answer.spoken).toMatch(/The split by product group and by item is on your screen\.$/);
  });
});
