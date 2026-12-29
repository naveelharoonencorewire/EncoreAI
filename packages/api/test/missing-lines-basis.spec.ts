import { describe, it, expect } from 'vitest';
import { asksForMissingLinesNotPrice, describeFollowUp } from '@nudge/shared';
import type { ConversationState, CustomerRef } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ClassificationService } from '../src/classification/classification.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import type { LlmProvider } from '../src/llm/llm.provider';
import { router } from './support/pipeline';

// what similar contractors buy that the account does not gets who buys each line, not bare names or an offer of pricing evidence
const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('a line they buy nothing in says who does buy it', () => {
  it('shows the buyers and the share figure, over two years, and stays grounded', async () => {
    const list = await router().runProductGroups({
      customer: williams,
      scope: scopeFromToken('priya'),
      filter: 'gap',
    });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).productGroups(list);
    expect(answer.written).toContain('with who buys each over the last two years');
    expect(answer.written).toMatch(
      /Electronics - bought by 67 of the 273 government accounts across the business, worth \$67,268 over two years at the government share/,
    );
    expect(new ValidationService().validateProductGroups(answer, list).ok).toBe(true);
  });
});

describe('what similar accounts buy is the gaps, not the pricing evidence', () => {
  it('reads the words', () => {
    expect(
      asksForMissingLinesNotPrice(
        'What product groups do they buy most, and what do similar contractors buy that DYNALECTRIC is not buying from us?',
      ),
    ).toBe(true);
    expect(
      asksForMissingLinesNotPrice('Not pricing. Which product lines do similar contractors buy that DYNALECTRIC buys nothing in?'),
    ).toBe(true);
    expect(asksForMissingLinesNotPrice('where are they missing margin against similar accounts')).toBe(false);
    // the account named last with the verb left off, which read as nothing about lines and went to where the price is short
    expect(asksForMissingLinesNotPrice("What do similar Industrial customers buy that Novak Limited doesn't?")).toBe(true);
    expect(asksForMissingLinesNotPrice("What do they buy that I don't stock?")).toBe(false);
  });

  it('names the offer for what it pulls', () => {
    expect(describeFollowUp({ intent: 'product_groups', groupFilter: 'gap' })).toBe('which product lines they buy nothing in');
  });

  const model: LlmProvider = {
    classify: async () => ({
      intent: 'group_performance',
      groupView: 'size',
      confidence: 0.8,
      entities: { customerName: null, productName: null, period: null, region: null },
      missingRequiredFields: [],
      requiresClarification: false,
      clarificationQuestion: null,
      candidateIntents: [],
      recommendedTool: 'GetProductGroupPerformance',
      alsoAsked: [{ intent: 'pricing_risk' }],
    }),
  } as unknown as LlmProvider;

  it('offers the gaps as the second half', async () => {
    const s = new ConversationStateStore().getOrCreate('s', {
      tenantId: '1001',
      userId: 'u',
      displayName: 'u',
      roles: ['rep'],
      custIds: [1],
      allowedCategories: ['Revenue'],
    });
    const state: ConversationState = { ...s, activeCustomer: williams, lastIntent: 'customer_briefing' };
    const turn = await new ClassificationService(model).classify(
      'What product groups do they buy most, and what do similar contractors buy that they are not buying from us?',
      state,
    );
    expect(turn.classification.alsoAsked).toEqual([{ intent: 'product_groups', groupFilter: 'gap' }]);
  });
});
