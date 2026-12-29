import { describe, expect, it, vi } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a maker named in the question, as in "What Milbank products should I discuss on a large multifamily project?", is not an account to ask about

const scope = scopeFromToken('dana');

describe('a name in the question that is not one of their accounts', () => {
  // the resolver knows the book; the classifier is guessing, and to a regex a maker and an account look the same
  it('answers from the trade rather than asking which account', async () => {
    const r = await pipeline().run('m1', scope, 'What Milbank products should I discuss on a large multifamily project?', 'c1');
    expect(r.outcome).toBe('answered');
    // the answer carries the trade badge, whatever the classifier called the question on the way in
    expect(r.answer?.written).toContain('General industry knowledge');
  });

  it('does the same for any maker the question names', async () => {
    for (const [i, q] of [
      'What Panduit products should I lead with on an industrial Ethernet job?',
      'Which Lutron products suit a school retrofit?',
    ].entries()) {
      const r = await pipeline().run(`m${i + 2}`, scope, q, `c${i}`);
      expect(r.outcome, q).not.toBe('clarify');
    }
  });

  // the whole point of going to the resolver: it knows which names are theirs, and a pattern is guessing
  it('takes an account the model failed to name, rather than asking for it again', async () => {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const llm = new FakeLlmProvider();
    const blind = new ClassificationService(llm);
    // the model returning no customer at all is the case this rescues, and it is the one a pattern cannot tell from the Milbank question
    vi.spyOn(blind, 'classify').mockImplementation(
      async () =>
        ({
          classification: { intent: 'revenue_facts', confidence: 0.9, entities: {}, recommendedTool: null },
          customerName: null,
          period: null,
          region: null,
          itemCode: null,
          invoiceNumber: null,
          itemQuery: null,
          latestInvoice: false,
        }) as never,
    );
    const p = new PipelineService(
      blind,
      new EntityResolutionService(data, cache),
      new SalesToolRouter(data, cache),
      new AnswerGenerationService(llm),
      new ValidationService(),
      new ConversationStateStore(),
    );
    const r = await p.run('m9', scope, 'how many orders has Williams Collective placed', 'c9');
    expect(r.outcome).not.toBe('clarify');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  // the clarification flow has to survive: a question naming nothing at all is still asked about
  it('still asks when the question names nobody', async () => {
    const r = await pipeline().run('m10', scope, 'Where am I priced too low?', 'c10');
    expect(r.outcome).toBe('clarify');
  });

  it('still asks for a plain figure question with no name in it', async () => {
    const r = await pipeline().run('m11', scope, 'what were their sales last month', 'c11');
    expect(r.outcome).toBe('clarify');
  });
});
