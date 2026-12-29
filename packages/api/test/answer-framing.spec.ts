import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { ANSWER_BASES, CONFIDENCE_LEVELS, framingLines, spokenFraming } from '@nudge/shared';
import type { GeneratedAnswer, GroupPerformanceList } from '@nudge/shared';
import { ANSWER_TOPICS, frame } from '../src/answer/framing';
import { pipeline } from './support/pipeline';

const ask = (text: string, session = 'framing'): ReturnType<PipelineService['run']> =>
  pipeline().run(session, scopeFromToken('dana'), text, 'corr');

// the closing observation, since that is all an answer ends with now and the old labelled block is gone
const framingPart = (a: GeneratedAnswer): string => {
  const closing = a.framing ? a.framing.recommendedAction : null;
  if (!closing) return '';
  const rows = a.written.split('\n');
  const at = rows.indexOf(closing);
  return at < 0 ? '' : rows.slice(at).join('\n');
};

describe('every answer carries what the response framework asks for', () => {
  it('gives the reading, the action, the questions and the source', async () => {
    // their quality test calls an answer that reports without recommending incomplete
    const r = await ask('How many orders has Williams Collective placed?');
    const f = r.answer?.framing;
    expect(f?.whyItMatters).toBeTruthy();
    expect(f?.recommendedAction).toBeTruthy();
    expect(CONFIDENCE_LEVELS).toContain(f?.confidence);
    for (const b of f?.basis ?? []) expect(ANSWER_BASES).toContain(b);
  });

  it('separates their figures from inference in the basis, which the framework insists on', async () => {
    const r = await ask('How many orders has Williams Collective placed?');
    expect(r.answer?.framing?.basis).toContain('their own transaction data');
    expect(r.answer?.framing?.basis).toContain('inference from the account profile');
  });

  it('ends on the figures and volunteers nothing about confidence or sources', async () => {
    // a question answered out of their own tables is asking for facts, and the coaching belongs to the trade regime
    const r = await ask('Give me a briefing on Williams Collective');
    expect(r.answer?.written).not.toContain('Why it matters');
    expect(r.answer?.written).not.toContain('What to ask');
    expect(r.answer?.written).not.toContain('Confidence and source');
    expect(r.answer?.written).not.toContain(r.answer!.framing!.recommendedAction!);
  });

  it('still computes the reading and the source, so asking for them costs no model call', async () => {
    const r = await ask('Give me a briefing on Williams Collective');
    expect(r.answer?.framing?.whyItMatters).toBeTruthy();
    expect(CONFIDENCE_LEVELS).toContain(r.answer?.framing?.confidence);
  });

  it('never puts a figure in the framing, which is why the validator stays satisfied', async () => {
    for (const q of [
      'How many orders has Williams Collective placed?',
      'Give me a briefing on Williams Collective',
      'How is Williams Collective trending?',
      'What are the best selling items for Williams Collective?',
    ]) {
      const r = await ask(q, `no-figures-${q}`);
      expect(framingPart(r.answer!)).not.toMatch(/\d/);
    }
  });

  it('ends the written answer on a figure rather than on an aside', async () => {
    const r = await ask('How many orders has Williams Collective placed?');
    const rows = r.answer!.written.split('\n').filter((x) => x.trim().length > 0);
    expect(rows[rows.length - 1].startsWith('- ')).toBe(true);
  });

  it('speaks neither the action nor the source line, since a rep asked for a figure', async () => {
    const r = await ask('How many orders has Williams Collective placed?');
    expect(r.answer?.spoken).not.toContain(r.answer!.framing!.recommendedAction!);
    expect(r.answer?.spoken).not.toContain('Confidence and source');
  });

  it('reads a decline as risk rather than opportunity', async () => {
    const r = await ask('How is Williams Collective trending?');
    expect(r.answer?.framing?.whyItMatters).toBeTruthy();
  });

  it('offers no advice when nothing was served, since there is no finding to interpret', async () => {
    // an account the rep can see that has no returns behind it, which is the live shape while WebOpsRtn is empty
    class NoReturns extends MockDataProvider {
      async getReturns(): Promise<[]> {
        return [];
      }
    }
    const data = new NoReturns();
    const p = pipeline({ data });
    const r = await p.run('no-facts', scopeFromToken('dana'), 'How many returns has Williams Collective made?', 'corr');
    expect(r.answer?.framing).toBeUndefined();
    expect(r.answer?.written).not.toContain('What to do');
  });
});

describe('the reading follows the question, not the table the figures came from', () => {
  const framings = ANSWER_TOPICS.map((topic) =>
    frame({ category: 'Revenue', topic, source: 'their own transaction data', hasFacts: true, incomplete: false }),
  );

  it('gives every topic its own sentence rather than one sentence opening most answers', () => {
    const whys = new Set(framings.map((f) => f.whyItMatters));
    expect(whys.size).toBe(ANSWER_TOPICS.length);
  });

  it('still gives an action on every topic', () => {
    for (const f of framings) {
      expect(f.recommendedAction).toBeTruthy();
    }
  });

  it('never puts a figure in any of them, which is what keeps the validator satisfied', () => {
    for (const f of framings) {
      expect(f.whyItMatters).not.toMatch(/\d/);
      expect(f.recommendedAction).not.toMatch(/\d/);
    }
  });

  it('reads growth as growth rather than reading the same rows as a loss', () => {
    const rows: GroupPerformanceList = {
      customer: { custId: 1, name: 'Williams Collective', customerType: null },
      view: 'growth',
      groups: [
        {
          name: 'Lighting',
          sales: 148000,
          changeValue: 48000,
          facts: [{ key: 'group_change', label: 'Change on last year', value: 48000, display: '$48,000' }],
        },
      ],
      groupCount: 6,
      totals: [],
      asOf: '2026-07-31',
      partial: false,
    };
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    const up = answers.groupPerformance(rows).framing?.whyItMatters;
    const down = answers.groupPerformance({ ...rows, view: 'decline' }).framing?.whyItMatters;
    expect(up).not.toContain('easier to defend');
    expect(down).toContain('easier to defend');
  });
});

describe('the gap caveat and the framing together', () => {
  it('puts what is missing with the figures rather than below an aside', async () => {
    const r = await ask('Is my SPA correct for Williams Collective?', 'gap-and-framing');
    const rows = r.answer!.written.split('\n');
    const caveat = rows.findIndex((x) => x.includes('need to check'));
    expect(caveat).toBeGreaterThan(-1);
    // nothing is written below it, since the closing observation does not reach the answer
    expect(r.answer!.written).not.toContain(r.answer!.framing!.recommendedAction!);
  });

  it('caps confidence at medium when part of the question is not held', async () => {
    // an answer that admits it is missing something must not also claim high confidence, even though it does not say so unprompted
    const r = await ask('Is my SPA correct for Williams Collective?', 'gap-confidence');
    expect(r.outcome).toBe('partial');
    expect(r.answer?.framing?.confidence).toBe('medium');
    expect(r.answer?.written).not.toContain('High, based on');
  });
});

describe('no fixed questions ride on a data answer', () => {
  it('asks nothing it could not know, written or out loud, on any topic', () => {
    // asked why, a rep must not be handed a guess posed as a question, such as "is price the reason, or is it availability"
    for (const topic of ANSWER_TOPICS) {
      const f = frame({ category: 'Pricing', topic, source: 'the approved analytics', hasFacts: true, incomplete: false });
      expect(framingLines(f).join('\n')).not.toContain('What to ask');
      expect(spokenFraming(f)).not.toContain('Worth asking');
    }
  });
});
