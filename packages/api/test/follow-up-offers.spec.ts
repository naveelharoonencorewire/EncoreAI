import { describe, it, expect } from 'vitest';
import { alsoAskedLine, withoutRepeats } from '@nudge/shared';
import type { Classification, FollowUp } from '@nudge/shared';
import { ClassificationService } from '../src/classification/classification.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

// an offer must never read "which product lines they buy nothing in and which product lines they buy nothing in", nor offer what the answer already shows

describe('what is offered under an answer', () => {
  it('offers a part once, however many parts were rewritten to it', () => {
    const main: FollowUp = { intent: 'group_performance', groupView: 'size' };
    const gaps: FollowUp = { intent: 'product_groups', groupFilter: 'gap' };
    const kept = withoutRepeats([gaps, { ...gaps, periodWindow: 'last_6_months' }], main);
    expect(kept).toHaveLength(1);
    expect(alsoAskedLine(kept)).toBe(
      "You also asked about which product lines they buy nothing in. Say the word and I'll pull that up next.",
    );
  });

  it('does not offer their order history under what they stopped buying, which carries every last purchase date', () => {
    expect(withoutRepeats([{ intent: 'order_history' }], { intent: 'item_facts', itemView: 'lapsed' })).toEqual([]);
    expect(withoutRepeats([{ intent: 'order_history' }], { intent: 'item_facts', itemView: 'top' })).toHaveLength(1);
  });

  it('does not offer the gains or the falls under movement either way', () => {
    const drift: FollowUp = { intent: 'group_performance', groupView: 'drift' };
    expect(withoutRepeats([{ intent: 'group_performance' }, { intent: 'group_performance', groupView: 'decline' }], drift)).toEqual([]);
    // the size of each group is not movement, so it is still offered
    expect(withoutRepeats([{ intent: 'group_performance', groupView: 'size' }], drift)).toHaveLength(1);
    // and growth alone does not cover the falls
    expect(
      withoutRepeats([{ intent: 'group_performance', groupView: 'decline' }], { intent: 'group_performance', groupView: 'growth' }),
    ).toHaveLength(1);
  });

  it('does not offer their margin under the pricing answer, whose own topic is their margin', () => {
    expect(withoutRepeats([{ intent: 'revenue_facts', focus: 'margin' }], { intent: 'pricing' })).toEqual([]);
    expect(withoutRepeats([{ intent: 'revenue_facts', focus: 'margin' }], { intent: 'pricing_risk' })).toEqual([]);
    expect(withoutRepeats([{ intent: 'revenue_facts', focus: 'orders' }], { intent: 'pricing' })).toHaveLength(1);
  });

  // the classifier calls it growth and the pipeline shows it both ways, so unfiltered the declines are offered under the answer showing them
  it('filters against the view the answer will show when the question asks both ways', async () => {
    class Growth extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'group_performance',
          groupView: 'growth',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'Williams Collective' },
          alsoAsked: [{ intent: 'group_performance' }, { intent: 'group_performance', groupView: 'decline' }],
        };
      }
    }
    const ask =
      'Which product groups drove their year-over-year growth, and which product groups declined? Show the dollar changes and comparison dates.';
    const state = new ConversationStateStore().getOrCreate('both-ways', scopeFromToken('dana'));
    const turn = await new ClassificationService(new Growth()).classify(ask, state);
    expect(turn.classification.alsoAsked ?? []).toEqual([]);
  });
});
