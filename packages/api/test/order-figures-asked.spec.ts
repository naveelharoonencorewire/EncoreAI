import { describe, it, expect } from 'vitest';
import { asksForOrderFigures } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { ClassificationService } from '../src/classification/classification.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

// order counts and average order values against last year are answered from the orders, not the sales trend with the orders offered after it

const ASK =
  'Compared with the previous year, are they ordering more often, placing larger orders, or both? Give the order counts, average order values, and periods.';

class Trend extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'trend_facts',
      focus: undefined,
      requiresClarification: false,
      entities: { ...c.entities, customerName: 'Williams Collective' },
      alsoAsked: [{ intent: 'revenue_facts', focus: 'orders' }],
    };
  }
}

describe('a question about order counts and order values', () => {
  it('is read from the words', () => {
    expect(asksForOrderFigures(ASK)).toBe(true);
    expect(asksForOrderFigures('how many orders have they placed')).toBe(true);
    expect(asksForOrderFigures('how are their sales trending')).toBe(false);
    expect(asksForOrderFigures('what orders are open')).toBe(false);
  });

  it('is answered from the orders view, with nothing left over to offer', async () => {
    const state = new ConversationStateStore().getOrCreate('orders', scopeFromToken('dana'));
    const turn = await new ClassificationService(new Trend()).classify(ASK, state);
    expect(turn.classification.intent).toBe('revenue_facts');
    expect(turn.classification.focus).toBe('orders');
    expect(turn.classification.alsoAsked ?? []).toEqual([]);
  });
});
