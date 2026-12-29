import { describe, it, expect } from 'vitest';
import type { ConversationState } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ClassificationService } from '../src/classification/classification.service';
import { toClassification } from '../src/realtime/voice-turn';

const state = {
  sessionId: 's',
  activeCustomer: null,
  lastIntent: null,
  pendingClarification: null,
  pendingFollowUp: null,
  clarifyStreak: 0,
} as unknown as ConversationState;
const classifier = new ClassificationService(new FakeLlmProvider());

// the spoken model sometimes reaches for the item list ranked by spend
function spoken(heard: string, view?: string) {
  const req = {
    sessionId: 's',
    callId: 'c',
    name: 'GetCustomerItems',
    arguments: { customerName: 'DYNALECTRIC COMPANY', heard, ...(view ? { view } : {}) },
  };
  return classifier.classify(heard, state, toClassification(req, heard) ?? undefined);
}

describe('what an account orders most often is the frequent items view', () => {
  it('moves the item list to it when the words ask how often', async () => {
    expect((await spoken('What does DYNALECTRIC COMPANY order most often?')).classification.intent).toBe('frequent_items');
    expect((await spoken('which items do they buy most frequently')).classification.intent).toBe('frequent_items');
  });

  it('leaves the item list for what they spend most on and for what they stopped buying', async () => {
    expect((await spoken('What are their top items by spend?')).classification.intent).toBe('item_facts');
    expect((await spoken('What did they used to order most often that they stopped buying?', 'lapsed')).classification.intent).toBe(
      'item_facts',
    );
  });
});
