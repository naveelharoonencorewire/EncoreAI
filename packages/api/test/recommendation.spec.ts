import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { GeneratedAnswer, RecommendationBundle, RecommendationDraft } from '@nudge/shared';
import { brandsNamedOutsidePool, NO_BASIS_FOR_RECOMMENDATION, RECOMMENDATION_BASIS, splitBasis } from '@nudge/shared';
import type { LlmProvider, RecommendInput } from '../src/llm/llm.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { scopeFromToken } from '../src/auth/permission';
import { ConversationStateStore } from '../src/conversation/state.store';
import { pipeline, router } from './support/pipeline';

// the step from a fact to something a rep can lead with, where every figure traces to their data and every maker to a code

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

// a model that reaches for a brand it was never handed, which is the exact failure the guard exists for
class BrandInventingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  classify: LlmProvider['classify'] = (i) => this.inner.classify(i);
  industry: LlmProvider['industry'] = (q) => this.inner.industry(q);
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
  async recommend(_input: RecommendInput): Promise<RecommendationDraft> {
    const text = "I'd lead with Lutron Vive for Williams Collective, it is the obvious fit.";
    return { spoken: text, written: text };
  }
}

// a model that invents a figure, which the existing allow list has to catch here as everywhere
class FigureInventingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  classify: LlmProvider['classify'] = (i) => this.inner.classify(i);
  industry: LlmProvider['industry'] = (q) => this.inner.industry(q);
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
  async recommend(_input: RecommendInput): Promise<RecommendationDraft> {
    const text = 'Williams Collective could do another $48,000 in enclosures next year.';
    return { spoken: text, written: text };
  }
}

describe('the bundle a recommendation rests on', () => {
  it('carries what they buy, what they do not, who they buy from, and every figure as a fact', async () => {
    const b = await router().runRecommendation({ customer: williams, scope, groupQuery: null });
    expect(b.strengths.length).toBeGreaterThan(0);
    expect(b.facts.length).toBeGreaterThan(0);
    // every strength figure is in the facts, so the validator can trace anything the model repeats
    for (const s of b.strengths) if (s.thisYear) expect(b.facts.some((f) => f.display.includes(s.thisYear as string))).toBe(true);
    expect(b.line).toBeNull();
    expect(b.pool).toBeNull();
  });

  it('puts both years of a group on one line with the direction, so the model cannot swap them', async () => {
    const b = await router().runRecommendation({ customer: williams, scope, groupQuery: null });
    const both = b.strengths.filter((s) => s.thisYear && s.lastYear);
    expect(both.length).toBeGreaterThan(0);
    for (const s of both) {
      const lines = b.facts.filter((f) => f.display.startsWith(`${s.name}: `));
      expect(lines).toHaveLength(1);
      expect(lines[0].display).toContain(`${s.thisYear} this year against ${s.lastYear} last year`);
    }
    expect(b.facts.some((f) => /, (?:up|down) on last year$/.test(f.display))).toBe(true);
  });

  it('names who sells a line when the rep names one, from the pool and nowhere else', async () => {
    const b = await router().runRecommendation({ customer: williams, scope, groupQuery: 'control' });
    expect(b.line).toBe('Control');
    expect(b.pool?.makers.map((m) => m.manufacturer)).toContain('Siemens');
    expect(b.facts.some((f) => f.display.startsWith('Siemens sells ') && f.display.includes('of Control'))).toBe(true);
  });
});

describe('the guard on makers', () => {
  it('flags a brand the answer was never handed', () => {
    expect(brandsNamedOutsidePool("I'd lead with Lutron Vive here.", ['Siemens'])).toEqual(['Lutron']);
  });

  it('lets a served maker through, and a shortening of one', () => {
    expect(brandsNamedOutsidePool('Eaton is already in the door, and Siemens beside it.', ['Eaton B-Line', 'Siemens'])).toEqual([]);
  });

  it('does not trip on a word inside another word', () => {
    expect(brandsNamedOutsidePool('The cabbage-shaped ABBD unit.', ['ABB'])).toEqual([]);
  });
});

describe('asked what to lead with, typed', () => {
  it('answers with the badge on, and every figure in it served', async () => {
    const r = await pipeline().run('r1', scope, 'what should I lead with for Williams Collective', randomUUID());
    expect(r.intent).toBe('recommendation');
    expect(r.outcome).toBe('answered');
    expect(splitBasis(r.answer?.written ?? '').basis).toBe(RECOMMENDATION_BASIS);
    expect(r.spans.some((s) => s.stage === 'validate' && s.status === 'ok')).toBe(true);
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('uses the line the rep named and the makers who sell it', async () => {
    const r = await pipeline().run('r2', scope, 'what should I lead with in control for Williams Collective', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('Siemens');
    expect(r.answer?.written).toContain('Control');
  });

  it('falls back to the figures when the model names a maker it was never handed', async () => {
    const r = await pipeline({ llm: new BrandInventingLlm() }).run(
      'r3',
      scope,
      'what should I lead with for Williams Collective',
      randomUUID(),
    );
    expect(r.outcome).toBe('answered');
    expect(JSON.stringify(r.answer)).not.toContain('Lutron');
    const fallback = r.spans.find((s) => s.stage === 'validate' && s.status === 'fallback');
    expect(fallback?.detail).toContain('maker not in the served pool: Lutron');
    // the fallback still carries the badge, since the figures it lists are the basis the recommendation would have had
    expect(splitBasis(r.answer?.written ?? '').basis).toBe(RECOMMENDATION_BASIS);
  });

  it('falls back when the model invents a figure', async () => {
    const r = await pipeline({ llm: new FigureInventingLlm() }).run(
      'r4',
      scope,
      'what should I lead with for Williams Collective',
      randomUUID(),
    );
    expect(JSON.stringify(r.answer)).not.toContain('48,000');
    expect(r.spans.some((s) => s.stage === 'validate' && s.status === 'fallback')).toBe(true);
  });

  it('asks which account when none is in play, rather than advising on nobody', async () => {
    const r = await pipeline().run('r5', scope, 'what should I lead with', randomUUID());
    expect(r.outcome).toBe('clarify');
  });

  it('keeps the account in play afterwards', async () => {
    const p = pipeline();
    await p.run('r6', scope, 'what should I lead with for Williams Collective', randomUUID());
    const next = await p.run('r6', scope, 'what are their top items', randomUUID());
    expect(next.outcome).toBe('answered');
    expect(next.resolvedCustomerName).toBe('Williams Collective');
  });

  it('holds the reasoning behind the answer for the rep who asks why', async () => {
    const p = pipeline();
    await p.run('r7', scope, 'what should I lead with for Williams Collective', randomUUID());
    const why = await p.run('r7', scope, 'why does that matter', randomUUID());
    expect(why.answer?.written).toContain('Lead with the one thing the figures point at');
  });
});

describe('asked what to lead with once the rep has named the install', () => {
  // a model that keeps what it was handed, so the test sees the install reach the prompt
  class Keeping extends FakeLlmProvider {
    seen: RecommendInput[] = [];
    override async recommend(input: RecommendInput): Promise<RecommendationDraft> {
      this.seen.push(input);
      return super.recommend(input);
    }
  }

  it('opens with the install and the maker proposed, written in code after the check on makers', async () => {
    const state = new ConversationStateStore();
    const held = state.getOrCreate('r9', scope);
    held.jobFacts = { '1': { installs: ['lighting controls'], proposing: 'Lutron', turn: 1 } };
    state.save(held);
    const llm = new Keeping();
    const r = await pipeline({ llm, state }).run('r9', scope, 'what should I lead with for Williams Collective', randomUUID());
    const first = "Lead with the lighting controls job you've described, putting Lutron forward.";
    expect(r.answer?.spoken.startsWith(first)).toBe(true);
    expect(r.answer?.written.startsWith(first)).toBe(true);
    expect(r.spans.some((s) => s.stage === 'validate' && s.status === 'ok')).toBe(true);
    expect(llm.seen[0].installs).toEqual(['lighting controls']);
  });

  it('opens with no job when no install is held', async () => {
    const llm = new Keeping();
    const r = await pipeline({ llm }).run('r10', scope, 'what should I lead with for Williams Collective', randomUUID());
    expect(r.answer?.spoken).not.toMatch(/job you've described/);
    expect(llm.seen[0].installs ?? null).toBeNull();
  });

  it('opens with the line the visit brief leads with when no install is held, and tells the model so', async () => {
    const llm = new Keeping();
    const p = pipeline({ llm });
    const brief = await p.run('r11', scope, "I'm seeing Williams Collective tomorrow", randomUUID());
    const led = brief.answer?.brief?.sections.find((s) => s.id === 'lead')?.lines[0] ?? '';
    const r = await p.run('r11', scope, 'what should I lead with for Williams Collective', randomUUID());
    const name = llm.seen[0].lead?.name ?? '';
    expect(name).not.toBe('');
    expect(led.startsWith(`Lead with ${name}`)).toBe(true);
    const first = r.answer?.spoken.slice(0, r.answer.spoken.indexOf('.') + 1) ?? '';
    expect(first.startsWith(`Lead with ${name}`)).toBe(true);
    expect(r.answer?.written.startsWith(first)).toBe(true);
    expect(llm.seen[0].lead?.opening).toBe(first);
    // the opening is code's, so it carries no figure the validator never saw
    expect(first).not.toMatch(/\d/);
    expect(r.spans.some((s) => s.stage === 'validate' && s.status === 'ok')).toBe(true);
  });

  it("lets the answer give the lead's own reason with its figures, which the check traces to the brief's read", async () => {
    // a model that gives the reason it was handed, word for word
    class Reasoning extends FakeLlmProvider {
      override async recommend(input: RecommendInput): Promise<RecommendationDraft> {
        const text = `${input.lead?.name ?? ''} for Williams Collective: ${input.lead?.why.slice('Why: '.length) ?? ''}.`;
        return { spoken: text, written: text };
      }
    }
    const r = await pipeline({ llm: new Reasoning() }).run('r13', scope, 'what should I lead with for Williams Collective', randomUUID());
    expect(r.answer?.written).toMatch(/\$[\d,]+/);
    expect(r.spans.some((s) => s.stage === 'validate' && s.status === 'ok')).toBe(true);
  });

  it('says the opening once when the model starts with it too', async () => {
    // a model that repeats the sentence it was told is already there
    class Echoing extends FakeLlmProvider {
      override async recommend(input: RecommendInput): Promise<RecommendationDraft> {
        const draft = await super.recommend(input);
        const first = input.lead?.opening ?? '';
        return { spoken: `${first} ${draft.spoken}`, written: `${first}\n\n${draft.written}` };
      }
    }
    const r = await pipeline({ llm: new Echoing() }).run('r15', scope, 'what should I lead with for Williams Collective', randomUUID());
    const first = r.answer?.spoken.slice(0, r.answer.spoken.indexOf('.') + 1) ?? '';
    expect(first.startsWith('Lead with')).toBe(true);
    expect(r.answer?.spoken.split(first).length).toBe(2);
    expect(r.answer?.written.split(first).length).toBe(2);
  });

  it('gives no lead of its own when the rep names a line of theirs', async () => {
    const llm = new Keeping();
    const r = await pipeline({ llm }).run('r14', scope, 'what should I lead with in control for Williams Collective', randomUUID());
    expect(llm.seen[0].bundle.line).not.toBeNull();
    expect(llm.seen[0].lead ?? null).toBeNull();
    expect(r.answer?.spoken).not.toMatch(/^Lead with/);
  });

  it('gives no lead of its own beside the install the rep named', async () => {
    const state = new ConversationStateStore();
    const held = state.getOrCreate('r12', scope);
    held.jobFacts = { '1': { installs: ['lighting controls'], turn: 1 } };
    state.save(held);
    const llm = new Keeping();
    await pipeline({ llm, state }).run('r12', scope, 'what should I lead with for Williams Collective', randomUUID());
    expect(llm.seen[0].lead ?? null).toBeNull();
  });
});

describe('when nothing is held', () => {
  it('says so instead of recommending from nothing', () => {
    expect(NO_BASIS_FOR_RECOMMENDATION).toContain("don't hold enough");
    const empty: RecommendationBundle = {
      customer: williams,
      asOf: 'June 2025',
      line: null,
      application: null,
      pool: null,
      strengths: [],
      gaps: [],
      lineBought: null,
      makersTheyBuy: [],
      whispers: [],
      facts: [],
      partial: false,
    };
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    expect(answers.recommendationTemplate(empty).spoken).toBe(NO_BASIS_FOR_RECOMMENDATION);
  });
});
