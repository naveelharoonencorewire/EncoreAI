import { describe, it, expect } from 'vitest';
import { priceMethodGap } from '@nudge/shared';
import type { Classification, ConversationState } from '@nudge/shared';
import { ClassificationService } from '../src/classification/classification.service';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

function classifierReturning(shape: unknown): ClassificationService {
  const llm = new FakeLlmProvider() as unknown as LlmProvider;
  llm.classify = async (_input: ClassifyInput) => shape as Classification;
  return new ClassificationService(llm);
}

function state(): ConversationState {
  return new ConversationStateStore().getOrCreate('gap', scopeFromToken('dana'));
}

// the model is told to set the topic beside a price method question and sometimes drops it, and a dropped gap reads as a complete answer
describe('a price method question keeps its gap when the model drops it', () => {
  it('reads an override question as the override gap', () => {
    expect(priceMethodGap("What's being overridden for I-AUTOMATION?")).toBe('price_overrides');
    expect(priceMethodGap('how many prices are we overriding')).toBe('price_overrides');
  });

  it('reads an agreement question as the agreement gap', () => {
    expect(priceMethodGap('Is my SPA correct for I-AUTOMATION?')).toBe('spa_arrangement');
    expect(priceMethodGap('how much is on a special pricing agreement')).toBe('spa_arrangement');
    expect(priceMethodGap('is their agreement price right')).toBe('spa_arrangement');
  });

  it('names nothing where the rep asked about neither', () => {
    expect(priceMethodGap('how much is contract priced')).toBeNull();
    expect(priceMethodGap('what is their pricing split')).toBeNull();
  });

  // both words in one breath asks which prices, which is the narrower of the two
  it('takes the override reading when the rep said both', () => {
    expect(priceMethodGap('is my SPA right or are prices being overridden')).toBe('price_overrides');
  });
});

describe('the classifier dropping the topic does not cost the caveat', () => {
  const ASKED = "What's being overridden for I-AUTOMATION?";

  it('reads the gap from the question when the model left it out', async () => {
    const turn = await classifierReturning({ intent: 'price_method', confidence: 0.9 }).classify(ASKED, state());
    expect(turn.classification.unsupportedTopic).toBe('price_overrides');
  });

  it('leaves a topic the model did set alone', async () => {
    const shape = { intent: 'price_method', confidence: 0.9, unsupportedTopic: 'spa_arrangement' };
    const turn = await classifierReturning(shape).classify(ASKED, state());
    expect(turn.classification.unsupportedTopic).toBe('spa_arrangement');
  });

  // the words settle which gap only where the price split is what answers, so nothing else picks one up
  it('names no gap on another intent that happens to say the word', async () => {
    const shape = { intent: 'pricing_risk', confidence: 0.9 };
    const turn = await classifierReturning(shape).classify('are we overriding too much on price', state());
    expect(turn.classification.unsupportedTopic ?? null).toBeNull();
  });
});
