import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { scopeFromToken } from '../src/auth/permission';
import { asksForMore, SPOKEN_SECONDS_BUDGET, spokenSeconds } from '@nudge/shared';
import type { AccountItemList } from '@nudge/shared';
import { forVoice } from '../src/answer/answer-generation.service';
import { pipeline, router } from './support/pipeline';

// the orders question asked by size is the widest answer in the matrix, sixteen figures from one row
const ORDERS = 'How many orders has Williams Collective placed, by order size?';

const QUESTIONS = [
  ORDERS,
  'Give me a briefing on Williams Collective',
  'What are the best selling items for Williams Collective?',
  'What has Williams Collective stopped buying?',
  'How is Williams Collective trending?',
  'What product groups does Williams Collective buy nothing in?',
  'What are the sales for Williams Collective over the last quarter?',
];

describe('a spoken answer stays inside the sixty second ceiling', () => {
  it('speaks every answer well inside the budget', async () => {
    for (const q of QUESTIONS) {
      const r = await pipeline().run(`budget-${q}`, scopeFromToken('dana'), q, 'corr');
      const secs = spokenSeconds(r.answer?.spoken ?? '');
      expect(secs, `${q} took ${Math.round(secs)}s`).toBeLessThan(SPOKEN_SECONDS_BUDGET / 2);
    }
  });

  it('holds nothing back when the whole answer fits, which is every approved answer', async () => {
    // the widest answer in the approved set is about 27 seconds, so the cap is a ceiling that a routine answer never reaches
    const r = await pipeline().run('cap', scopeFromToken('dana'), ORDERS, 'corr');
    const spoken = r.answer?.spoken ?? '';
    expect(spoken).toContain('Total orders');
    expect(spoken).toContain('Single-item order sales');
    expect(spoken).not.toContain('Say more');
  });

  it('keeps every figure in the written answer, since a screen can hold what a rep cannot', async () => {
    const r = await pipeline().run('written', scopeFromToken('dana'), ORDERS, 'corr');
    expect(r.answer?.written).toContain('Single-item order sales');
    expect(r.answer?.factualClaims.length).toBeGreaterThan(10);
  });
});

describe('a list too long to speak is cut at the budget, not at a fixed count', () => {
  const answers = new AnswerGenerationService(new FakeLlmProvider());

  // one line per item, about seven words each, so it takes a lot of them to reach a minute
  const longList = (n: number): AccountItemList => ({
    customer: { custId: 1, name: 'Williams Collective', customerType: null },
    source: 'MainSlsHist',
    title: 'their order history',
    items: Array.from({ length: n }, (_, i) => ({
      label: `Product line number ${i + 1}`,
      facts: [{ key: 'sales', label: 'Sales', value: 1000 + i, display: `$${1000 + i}` }],
    })),
    asOf: '2026-02-28',
    partial: false,
  });

  it('speaks a short list whole', () => {
    const a = answers.items(longList(6));
    expect(a.heldBack).toBeUndefined();
    expect(a.spoken).toContain('Product line number 6');
  });

  it('stops a long list inside the sixty second ceiling', () => {
    const a = answers.items(longList(60));
    expect(a.heldBack).toBeDefined();
    expect(spokenSeconds(a.spoken)).toBeLessThan(SPOKEN_SECONDS_BUDGET);
    // and it says so when it stops, which is the whole point
    expect(a.spoken).toContain('Say more');
  });

  it('speaks more of a long list than a fixed count of three would', () => {
    const a = answers.items(longList(60));
    expect(a.spoken).toContain('Product line number 10');
  });

  it('puts the word the rep has to say at the very end, after the action', () => {
    const a = answers.items(longList(60));
    expect(a.spoken.trimEnd().endsWith('go through the rest of the lines.')).toBe(true);
  });

  it('points a voice rep at the screen rather than promising to continue', () => {
    const a = answers.items(longList(60));
    const voice = forVoice(a.spoken);
    expect(voice).not.toContain('Say more');
    // the figures are not dropped in silence, which is what stripping the line outright would have done
    expect(voice.trimEnd().endsWith('The rest is on your screen.')).toBe(true);
  });
});

describe('saying more reads the rest instead of repeating the answer', () => {
  // seeded by hand, since no approved answer is long enough to hold anything back
  function withHeld(lines: string[]): { p: PipelineService; store: ConversationStateStore } {
    const store = new ConversationStateStore();
    const p = pipeline({ state: store });
    const state = store.getOrCreate('held', scopeFromToken('dana'));
    state.pendingMore = { lines, noun: 'lines' };
    store.save(state);
    return { p, store };
  }

  it('serves the next few lines with no model call and no tool', async () => {
    const { p } = withHeld(['Fourth line.', 'Fifth line.', 'Sixth line.', 'Seventh line.']);
    const next = await p.run('held', scopeFromToken('dana'), 'more', 'corr');
    expect(next.outcome).toBe('answered');
    expect(next.tool).toBeNull();
    expect(next.llmCalls).toHaveLength(0);
    expect(next.answer?.spoken).toContain('Fourth line');
  });

  it('walks the whole list and then stops offering', async () => {
    const { p } = withHeld(['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.']);
    let last = '';
    for (let i = 0; i < 10; i += 1) {
      const r = await p.run('held', scopeFromToken('dana'), 'more', 'corr');
      last = r.answer?.spoken ?? '';
      if (!last.includes('Say more')) break;
    }
    // the last page offers nothing further, which is how a rep knows the list is done
    expect(last).not.toContain('Say more');
    expect(last).toContain('Seven');
  });

  it('treats more as a new question when nothing is held back', async () => {
    const p = pipeline();
    const r = await p.run('nothing-held', scopeFromToken('dana'), 'more', 'corr');
    // it goes to the classifier, so the pagination path never answers it from an empty list
    expect(r.answer?.spoken ?? '').not.toContain('Say more for the rest');
  });

  it('makes no such offer on the voice path, which keeps no held lines and holds every figure already', async () => {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const voice = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
    );
    const { result } = await voice.executeToolCall(
      scopeFromToken('dana'),
      { sessionId: 's', callId: 'c1', name: 'GetCustomerItems', arguments: { customerName: 'Williams Collective' } },
      'corr',
    );
    expect(result.spoken).not.toContain('Say more');
    // the model is handed every figure regardless, so nothing is lost by leaving the offer out
    expect(result.figures.length).toBeGreaterThan(3);
  });

  it('never mistakes a real question for asking to continue', () => {
    expect(asksForMore('more')).toBe(true);
    expect(asksForMore('tell me more')).toBe(true);
    expect(asksForMore('the rest')).toBe(true);
    expect(asksForMore('tell me more about their pricing')).toBe(false);
    expect(asksForMore('what more do they buy')).toBe(false);
    expect(asksForMore('Williams Collective')).toBe(false);
  });
});

describe('an order count asked for alone', () => {
  it('answers the orders and average order value both years, and no size band', async () => {
    const r = await pipeline().run(
      'totals',
      scopeFromToken('dana'),
      'What about the order count and average order value for Williams Collective?',
      'corr',
    );
    const w = r.answer?.written ?? '';
    expect(w).toContain('Total orders');
    expect(w).toContain('Average order value');
    expect(w).not.toContain('Single-item order');
    expect(w).not.toContain('Normal orders');
  });
});

describe('the order totals cut and the cache', () => {
  it('serves the bands to a question about them after an order count was asked of the same account', async () => {
    const p = pipeline();
    await p.run('cut-1', scopeFromToken('dana'), 'What about the order count and average order value for Williams Collective?', 'corr');
    const r = await p.run('cut-2', scopeFromToken('dana'), 'How many orders were sold at a loss for Williams Collective?', 'corr');
    expect(r.answer?.written ?? '').toContain('Orders sold at a loss');
  });
});
