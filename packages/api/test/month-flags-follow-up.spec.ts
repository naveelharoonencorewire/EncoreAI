import { describe, it, expect } from 'vitest';
import { MONTHLY_FEED_TITLE } from '@nudge/shared';
import type { Whisper, WhisperCategory } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// after the month's flags, "what other product groups" asks for more of the month, never the year on another basis

const drop = (group: string, rank: number): Partial<Whisper> => ({
  id: `drop-${rank}`,
  channelId: 109,
  channelDescription: 'Product Group Decrease',
  category: 'Monthly',
  text: `Sales for ${group} decreased by 60%. This month sales were $1,${rank}00. Average monthly purchases are typically $4,${rank}00.`,
  productCategory: group,
  rank,
});

class WithDrops extends MockDataProvider {
  constructor(private readonly drops: Partial<Whisper>[]) {
    super();
  }

  override async getWhispers(custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    const base = await super.getWhispers(custId, categories);
    const like = base.find((w) => w.category === 'Monthly') ?? base[0];
    return categories.includes('Monthly') && like
      ? [...this.drops.map((d) => ({ ...like, shortText: null, spokenText: null, ...d })), ...base]
      : base;
  }
}

function pipeline(drops: Partial<Whisper>[]): PipelineService {
  const data = new WithDrops(drops);
  return buildPipeline({ data });
}

const MONTH = 'What product groups fell below their usual month for Williams Collective?';
const FIVE = ['Wire', 'Conduit', 'Tools', 'Fittings', 'Boxes'].map((g, i) => drop(g, i + 1));

describe('the month flags a follow-up continues', () => {
  it('leads a usual month question with the flags, and labels the account total as the calendar month', async () => {
    const p = pipeline(FIVE);
    const r = await p.run('f1', scopeFromToken('dana'), MONTH, 'corr');
    const w = r.answer?.written ?? '';
    expect(w.indexOf(MONTHLY_FEED_TITLE)).toBeGreaterThan(-1);
    expect(w.indexOf(MONTHLY_FEED_TITLE)).toBeLessThan(w.indexOf('The whole account over the calendar month:'));
    expect(w.indexOf('The whole account over the calendar month:')).toBeLessThan(w.indexOf('Sales in the last month'));
    expect(r.answer?.spoken).toMatch(/^Williams Collective\. Sales for Wire decreased/);
  });

  it('says nothing about this month being finer than their figures, under flags that say this month themselves', async () => {
    const r = await pipeline(FIVE).run(
      'f0',
      scopeFromToken('dana'),
      'Which product groups is Williams Collective buying less of this month than usual?',
      'corr',
    );
    expect(r.answer?.written ?? '').toContain(MONTHLY_FEED_TITLE);
    expect(r.answer?.written ?? '').not.toMatch(/can't break out/);
    expect(r.answer?.spoken ?? '').not.toMatch(/can't break out/);
  });

  it('takes the note out whichever wording it came in, so asking twice in a session leaves it out both times', async () => {
    const p = pipeline(FIVE);
    const asked = 'Which product groups is Williams Collective buying less of this month than usual?';
    await p.run('f9', scopeFromToken('dana'), asked, 'c1');
    const again = await p.run('f9', scopeFromToken('dana'), asked, 'c2');
    for (const said of [again.answer?.written ?? '', again.answer?.spoken ?? '']) {
      expect(said).not.toMatch(/can't break out|can't give this month|a whole month at a time/);
    }
  });

  it('lists the groups flagged beyond the ones shown, then says when none are left', async () => {
    const p = pipeline(FIVE);
    const scope = scopeFromToken('dana');
    await p.run('f2', scope, MONTH, 'corr');
    const next = await p.run('f2', scope, 'What other product groups?', 'corr');
    const w = next.answer?.written ?? '';
    expect(w).toContain('Sales for Fittings decreased');
    expect(w).toContain('Sales for Boxes decreased');
    expect(w).not.toContain('Sales for Wire decreased');
    expect(w).not.toMatch(/last year/i);
    const last = await p.run('f2', scope, 'any others?', 'corr');
    expect(last.answer?.written).toBe(
      'No other product group fell below its usual month for Williams Collective. Ask about the year to see the groups down on last year.',
    );
  });

  it('says plainly that no other group fell when the month flagged only the ones shown', async () => {
    const p = pipeline([drop('Wire', 1)]);
    const scope = scopeFromToken('dana');
    await p.run('f3', scope, MONTH, 'corr');
    const next = await p.run('f3', scope, 'What other product groups?', 'corr');
    expect(next.answer?.written).toContain('No other product group fell below its usual month for Williams Collective.');
  });

  it('leaves a full question that starts "what other" as its own question', async () => {
    const p = pipeline(FIVE);
    const scope = scopeFromToken('dana');
    await p.run('f4', scope, MONTH, 'corr');
    const next = await p.run('f4', scope, 'what other products should I sell them in lighting', 'corr');
    expect(next.answer?.written ?? '').not.toContain('below its usual month');
  });
});
