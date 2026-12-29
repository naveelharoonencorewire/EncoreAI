import { describe, it, expect } from 'vitest';
import type { Classification, ConversationState } from '@nudge/shared';
import { ClassificationService } from '../src/classification/classification.service';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

// the provider catches a JSON parse failure and nothing else, so valid JSON in the wrong shape would reach the pipeline and throw

function classifierReturning(shape: unknown): ClassificationService {
  const llm = new FakeLlmProvider() as unknown as LlmProvider;
  llm.classify = async (_input: ClassifyInput) => shape as Classification;
  return new ClassificationService(llm);
}

function state(): ConversationState {
  return new ConversationStateStore().getOrCreate('shape', scopeFromToken('dana'));
}

const ASKED = 'what were their sales last year';

describe('anything the model returns is untrusted input', () => {
  it('survives a valid object with no entities block at all', async () => {
    const turn = await classifierReturning({ intent: 'revenue_facts', confidence: 0.9 }).classify(ASKED, state());
    expect(turn.classification.intent).toBe('revenue_facts');
    expect(turn.customerName).toBeNull();
  });

  it('survives entities being something other than an object', async () => {
    for (const entities of ['', 0, [], null, true]) {
      const turn = await classifierReturning({ intent: 'revenue_facts', confidence: 0.9, entities }).classify(ASKED, state());
      expect(turn.classification.entities.customerName).toBeNull();
    }
  });

  it('reads a field of the wrong type as not given, and the turn goes on', async () => {
    for (const odd of [123, ['Williams Collective'], { name: 'Williams Collective' }, true]) {
      const entities = { customerName: odd, productName: odd, period: odd, region: odd, itemCode: odd, invoiceNumber: odd, itemQuery: odd };
      const turn = await classifierReturning({ intent: 'revenue_facts', confidence: 0.9, entities }).classify(ASKED, state());
      const e = turn.classification.entities;
      expect([e.customerName, e.productName, e.period, e.region, e.itemCode, e.invoiceNumber, e.itemQuery]).toEqual([
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ]);
      expect(turn.customerName).toBeNull();
    }
  });

  it('keeps a period given as a from and to pair, and the fields given right', async () => {
    const entities = {
      customerName: 'Williams Collective',
      productName: null,
      period: { from: '2026-01-01', to: '2026-03-31' },
      region: null,
      latestInvoice: true,
    };
    const turn = await classifierReturning({ intent: 'revenue_facts', confidence: 0.9, entities }).classify(ASKED, state());
    expect(turn.classification.entities.period).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(turn.classification.entities.latestInvoice).toBe(true);
    expect(turn.customerName).toBe('Williams Collective');
  });

  it('still reads the account already in play when the block is missing', async () => {
    const s = state();
    s.activeCustomer = { custId: 1, name: 'WILLIAMS COLLECTIVE', customerType: null };
    const turn = await classifierReturning({ intent: 'revenue_facts', confidence: 0.9 }).classify(ASKED, s);
    expect(turn.customerName).toBe('WILLIAMS COLLECTIVE');
  });

  it('asks rather than guessing when there is no intent to read', async () => {
    const turn = await classifierReturning({ confidence: 0.9 }).classify(ASKED, state());
    expect(turn.classification.intent).toBe('clarification_required');
  });

  it('reads a missing confidence as none rather than as a number that is not one', async () => {
    const turn = await classifierReturning({ intent: 'revenue_facts' }).classify(ASKED, state());
    expect(Number.isFinite(turn.classification.confidence)).toBe(true);
  });

  it('survives the model returning nothing at all', async () => {
    for (const shape of [null, undefined, 'answered', 42]) {
      const turn = await classifierReturning(shape).classify(ASKED, state());
      expect(turn.classification.intent).toBe('clarification_required');
    }
  });
});
