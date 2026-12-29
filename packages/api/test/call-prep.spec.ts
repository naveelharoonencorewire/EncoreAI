import { describe, it, expect } from 'vitest';
import {
  asksForCallPrep,
  asksForProductTypes,
  CALL_PREP_NOTE,
  picksFrom,
  PRODUCT_TYPES_NOTE,
  SOURCES_HEADING,
  withoutFigures,
} from '@nudge/shared';
import type { CallPrepDraft, Classification, GeneratedAnswer } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { CallPrepInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// three questions and three actions asked for get those and not another briefing, and a recommendation after research is more than the research and an offer

const ASK = 'Give me three questions to ask Williams Collective on my next sales call and three actions I should take afterward.';

describe('call preparation is read from the words', () => {
  it('reads the full question and leaves a plain briefing alone', () => {
    expect(
      asksForCallPrep(
        'Based on this account data, give me three questions to ask DYNALECTRIC on my next sales call and three actions I should take afterward.',
      ),
    ).toBe(true);
    expect(asksForCallPrep("Let's use DYNALECTRIC COMPANY. Brief me on the account before I call them.")).toBe(false);
    expect(asksForCallPrep('What should I say to them on my next call?')).toBe(true);
    expect(asksForCallPrep('what could I bring up with them')).toBe(true);
    expect(asksForCallPrep('what should I talk to them about')).toBe(true);
    expect(asksForCallPrep('what did they say about pricing last time')).toBe(false);
  });
});

describe('questions and actions sit under the facts they rest on', () => {
  it('answers with the three parts and says which part is a suggestion', async () => {
    const r = await pipeline().run('prep', scopeFromToken('dana'), ASK, 'c1');
    const w = r.answer?.written ?? '';
    expect(w).toContain('### From their data');
    expect(w).toContain('### Questions to ask');
    expect(w).toContain('### After the call');
    expect(w).toContain(CALL_PREP_NOTE);
    expect(r.tool).toBe('GetCustomerBriefing');
  });

  it('drops a suggestion that brings a figure of its own', async () => {
    class Inventing extends FakeLlmProvider {
      override async callPrep(input: CallPrepInput): Promise<CallPrepDraft> {
        const d = await super.callPrep(input);
        return { questions: ['Would they commit to $250,000 next year?', ...d.questions.slice(1)], actions: d.actions };
      }
    }
    const r = await pipeline({ answerLlm: new Inventing() }).run('prep', scopeFromToken('dana'), ASK, 'c1');
    expect(r.answer?.written).not.toContain('250,000');
    expect(r.answer?.written).toContain('### Questions to ask');
  });

  it('offers none of the parts the briefing covers, and answers one it does not under it', async () => {
    class ListedTheParts extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return {
          ...c,
          alsoAsked: [
            { intent: 'trend_facts' },
            { intent: 'revenue_facts', focus: 'orders' },
            { intent: 'group_performance', groupView: 'concentration' },
            { intent: 'pricing_risk' },
            { intent: 'revenue' },
            { intent: 'returns_facts' },
          ],
        } as Classification;
      }
    }
    const p = pipeline({ classifierLlm: new ListedTheParts() });
    const r = await p.run('prep', scopeFromToken('dana'), ASK, 'c1');
    const w = r.answer?.written ?? '';
    expect(w).toContain('### Questions to ask');
    expect(w).toMatch(/Williams Collective, over the last year/);
    expect(w).toContain('Returns:');
    expect(w).not.toContain('You also asked about');
    for (const covered of ['compare with last year', 'order figures', 'concentrated', 'price is short', 'revenue opportunities'])
      expect(w).not.toContain(covered);
  });

  it('keeps a digit that belongs to a line name', () => {
    expect(withoutFigures(['Ask about 2 Pole breakers', 'Ask about 3 more lines'], ['2 Pole Breakers'])).toEqual([
      'Ask about 2 Pole breakers',
    ]);
  });
});

describe('product types after research are their own lines, marked as inference', () => {
  it('reads a research question that asks for product types', () => {
    expect(
      asksForProductTypes(
        "Use current public web research to identify DYNALECTRIC's markets, then recommend three product types I could sell them.",
      ),
    ).toBe(true);
    expect(
      asksForProductTypes(
        'Research AMAZON AWS using current public sources, then combine verified external facts with our account data to give two relevant sales hypotheses.',
      ),
    ).toBe(true);
    expect(asksForProductTypes('What is happening at Amazon AWS?')).toBe(false);
  });

  it('keeps only lines it was given, spelled as given', () => {
    const picks = picksFrom(
      {
        picks: [
          { group: 'lighting', why: 'a' },
          { group: 'Quantum Widgets', why: 'b' },
          { group: 'Lighting', why: 'c' },
        ],
      },
      ['Lighting', 'Electronics'],
    );
    expect(picks).toEqual([{ group: 'Lighting', why: 'a' }]);
  });

  it('puts their data and the inference between the findings and the sources', async () => {
    const list = await router().runProductGroups({
      customer: { custId: 1, name: 'Williams Collective', customerType: 'Government' },
      scope: scopeFromToken('priya'),
      filter: 'all',
    });
    const research: GeneratedAnswer = {
      spoken: 'They build data centers.',
      written: [
        '## Williams Collective',
        '- They build data centers. (Example)',
        '',
        SOURCES_HEADING,
        '- Example: https://example.com',
      ].join('\n'),
      factualClaims: ['They build data centers.'],
      suggestedTalkingPoints: [],
    };
    const gap = list.groups.find((g) => !g.buying)!.name;
    const out = new AnswerGenerationService(new FakeLlmProvider()).withProductTypes(research, list, [
      { group: gap, why: 'Data centers need it.' },
    ]);
    const rows = out.written.split('\n');
    expect(rows[1]).toBe('### Public information');
    const data = rows.indexOf('### From your own account data');
    const inference = rows.indexOf('### My inference: product types to raise');
    const sources = rows.indexOf(SOURCES_HEADING);
    expect(data).toBeGreaterThan(1);
    expect(inference).toBeGreaterThan(data);
    expect(sources).toBeGreaterThan(inference);
    expect(out.written).toContain(`- ${gap}: Data centers need it.`);
    expect(out.written).toContain(PRODUCT_TYPES_NOTE);
  });
});
