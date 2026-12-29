import { describe, it, expect } from 'vitest';
import { acceptsFollowUp, alsoAskedLine, describeFollowUp, INTENT_TOPICS, INTENTS } from '@nudge/shared';
import type { Classification, ConversationState, PeriodWindow } from '@nudge/shared';
import type { LlmProvider } from '../src/llm/llm.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

describe('a compound question says what it did not answer', () => {
  it('answers both parts when both are views of the one tool', async () => {
    // the shape of an approved question that asks more than one thing, where the second half is the items they stopped buying
    const r = await pipeline().run(
      's1',
      scopeFromToken('dana'),
      'What are the key items for Williams Collective? Have any of them fallen away?',
      'c1',
    );
    expect(r.intent).toBe('item_facts');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain('You also asked about');
  });

  it('answers every part in one reply on screen, each under its own heading', async () => {
    const r = await pipeline().run(
      's2',
      scopeFromToken('dana'),
      'What are the largest product groups for Williams Collective? What are their best selling items?',
      'c2',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('Williams Collective - their largest product groups');
    expect(r.answer?.written).toContain('Williams Collective - top items by sales');
    expect(r.answer?.written).not.toContain('You also asked about');
  });

  it('says the first part on voice and puts the rest on screen, never in what the model is handed to say', async () => {
    const r = await pipeline().run(
      's3',
      scopeFromToken('dana'),
      'What are the largest product groups for Williams Collective? What are their best selling items?',
      'c3',
      undefined,
      {},
    );
    expect(r.answer?.spoken).toMatch(/The rest of what you asked is on your screen\.$/);
    expect(r.answer?.spoken).not.toContain('top items');
    expect(r.answer?.written).not.toContain('top items by sales');
    expect(r.onScreen).toContain('Williams Collective - top items by sales');
  });

  it('leaves a single question alone', async () => {
    const r = await pipeline().run('s4', scopeFromToken('dana'), 'What are the best selling items for Williams Collective?', 'c4');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain('You also asked about');
  });

  it('does not offer a follow-up when both halves land on one intent', async () => {
    // the order figures all live in one slice, so nothing was left unanswered to offer
    const r = await pipeline().run(
      's5',
      scopeFromToken('dana'),
      'How many orders has Williams Collective placed? What is the average order size?',
      'c5',
    );
    expect(r.answer?.written ?? '').not.toContain('You also asked about');
  });
});

describe('which parts are stacked', () => {
  function listing(alsoAsked: Classification['alsoAsked']): { p: PipelineService; resolver: EntityResolutionService } {
    class Listed extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return { ...c, alsoAsked } as Classification;
      }
    }
    const data = new MockDataProvider();
    const cache = new CacheService();
    const resolver = new EntityResolutionService(data, cache);
    const p = new PipelineService(
      new ClassificationService(new Listed()),
      resolver,
      new SalesToolRouter(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
      new ConversationStateStore(),
    );
    return { p, resolver };
  }

  it('offers a whole-book part, whose follow-up carries no view to answer it by', async () => {
    const { p } = listing([{ intent: 'portfolio' }]);
    const r = await p.run(
      'w1',
      scopeFromToken('dana'),
      'What are the largest product groups for Williams Collective? And how does that compare?',
      'c1',
    );
    expect(r.answer?.written).toContain('You also asked about how your accounts compare');
    expect(r.outcome).toBe('partial');
  });

  it('drops a part whose every line is already on screen above it', async () => {
    const { p } = listing([{ intent: 'revenue_facts' }]);
    const r = await p.run('w2', scopeFromToken('dana'), "What are Williams Collective's annual sales and their headline figures?", 'c2');
    const headings = (r.answer?.written ?? '').split('\n').filter((l) => l.startsWith('## '));
    expect(headings).toHaveLength(1);
    expect(r.answer?.written).not.toContain('You also asked about');
  });

  it('drops a shorter period nobody named, which "this year against last" was listed as', async () => {
    const { p } = listing([{ intent: 'period_sales' }]);
    const r = await p.run(
      'w4',
      scopeFromToken('dana'),
      "What's Williams Collective's gross margin this year, and how does it compare with last year?",
      'c4',
    );
    expect(r.answer?.written).not.toContain('a shorter period');
    expect((r.answer?.written ?? '').split('\n').filter((l) => l.startsWith('## '))).toHaveLength(1);
  });

  it('keeps a shorter period the words name', async () => {
    const { p } = listing([{ intent: 'period_sales' }]);
    const r = await p.run('w5', scopeFromToken('dana'), "What's Williams Collective's gross margin, and their sales last quarter?", 'c5');
    expect((r.answer?.written ?? '').split('\n').filter((l) => l.startsWith('## ')).length).toBeGreaterThan(1);
  });

  it('never reads the yes that takes a part as the name of an account', async () => {
    const { p, resolver } = listing([{ intent: 'item_facts' }]);
    const seen: string[] = [];
    const resolve = resolver.resolve.bind(resolver);
    resolver.resolve = (async (name: string | null, ...rest: unknown[]) => {
      seen.push(String(name));
      return (resolve as (...a: unknown[]) => unknown)(name, ...rest);
    }) as typeof resolver.resolve;
    await p.run('w3', scopeFromToken('dana'), 'What are the largest product groups for Williams Collective? And their top items?', 'c3');
    expect(seen).not.toContain('yes');
  });
});

describe('a plain yes picks up the rest', () => {
  it('answers the second part for the account the first resolved, without asking which account again', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    const first = await p.run(
      'f1',
      scope,
      'What are the largest product groups for Williams Collective? What are their best selling items?',
      'c1',
    );
    expect(first.intent).toBe('group_performance');
    expect(first.resolvedCustomerName).toBe('Williams Collective');
    expect(first.answer?.written).toContain('Williams Collective - top items by sales');
    expect(first.answer?.written).not.toMatch(/Which customer/);
  });

  it('offers nothing further once the last part is answered', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('f2', scope, 'What are the largest product groups for Williams Collective? What are their best selling items?', 'c1');
    const second = await p.run('f2', scope, 'yes', 'c2');
    expect(second.answer?.written ?? '').not.toContain('You also asked about');
  });

  it('treats a real question as a question rather than a yes', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('f3', scope, 'What are the largest product groups for Williams Collective? What are their best selling items?', 'c1');
    const second = await p.run('f3', scope, 'how many returns have they made', 'c2');
    expect(second.intent).toBe('returns_facts');
  });
});

describe('the phrasing a rep hears', () => {
  it('names every answerable intent in words', () => {
    // an unnamed intent would reach a rep as "you also asked about item_facts"
    const answerable = INTENTS.filter((i) => i !== 'clarification_required' && i !== 'unsupported_request');
    const missing = answerable.filter((i) => !INTENT_TOPICS[i]);
    expect(missing).toEqual([]);
  });

  it('names the view apart, since both halves of one question can share an intent', () => {
    // "key items? have any fallen away?" is item_facts twice, and the intent alone would describe the wrong half
    expect(describeFollowUp({ intent: 'item_facts', itemView: 'lapsed' })).toBe('what they have stopped buying');
    expect(describeFollowUp({ intent: 'item_facts', itemView: 'top' })).toBe('their top items');
  });

  it('reads as a list and offers rather than apologises', () => {
    const line = alsoAskedLine([{ intent: 'item_facts' }, { intent: 'returns_facts' }]);
    expect(line).toBe("You also asked about their top items and their returns. Say the word and I'll pull that up next.");
    expect(alsoAskedLine([])).toBeNull();
  });

  it('offers one window rather than four the rep cannot tell apart', async () => {
    // otherwise it reads back "how a shorter period looks, how a shorter period looks, how a shorter period looks and how a shorter period looks"
    const windows: PeriodWindow[] = ['last_month', 'last_quarter', 'last_6_months'];
    const llm: Pick<LlmProvider, 'classify'> = {
      classify: async (): Promise<Classification> => ({
        intent: 'item_facts',
        confidence: 0.9,
        entities: { customerName: 'Williams Collective', productName: null, period: null, region: null },
        missingRequiredFields: [],
        requiresClarification: false,
        clarificationQuestion: null,
        candidateIntents: [],
        recommendedTool: null,
        alsoAsked: windows.map((periodWindow) => ({ intent: 'period_sales', periodWindow })),
      }),
    };
    const state = { activeCustomer: null, activePeriod: null, activeRegion: null } as ConversationState;
    const turn = await new ClassificationService(llm as LlmProvider).classify('anything', state);
    expect(turn.classification.alsoAsked).toHaveLength(1);
  });

  it('accepts a yes and not a new question', () => {
    for (const yes of ['yes', 'Yes please', 'go on', 'ok', 'do it', 'sure']) {
      expect(acceptsFollowUp(yes)).toBe(true);
    }
    for (const no of ['yes but what about returns', 'how many returns', 'no', 'what else']) {
      expect(acceptsFollowUp(no)).toBe(false);
    }
  });
});
