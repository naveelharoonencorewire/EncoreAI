import { describe, it, expect } from 'vitest';
import type { Classification, ConversationState, CustomerRef, IntentName } from '@nudge/shared';
import { guardRefusal } from '../src/classification/refusal-guard';
import { ClassificationService } from '../src/classification/classification.service';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('guardRefusal only ever rescues a wrongly refused account question', () => {
  it.each([
    ['what is their gross margin', 'pricing'],
    ['whats the margin like on them', 'pricing'],
    ['are they profitable', 'pricing'],
    ['what margin are we making on that account', 'pricing'],
    ['are we discounting them too much', 'pricing'],
  ])('rescues a wrongly refused account question: %s', (text, intent) => {
    // these routed to unsupported_request with the account already in context
    const r = guardRefusal('unsupported_request', text, 'Williams Collective');
    expect(r.overridden).toBe(true);
    expect(r.intent).toBe(intent);
  });

  it('rescues a question that names the account instead of using a pronoun', () => {
    const r = guardRefusal('unsupported_request', 'what is the margin on Williams Collective', 'Williams Collective');
    expect(r.overridden).toBe(true);
    expect(r.intent).toBe('pricing');
  });

  it.each([
    ['what is the capital of France', 'no account topic at all'],
    ['send an email to the buyer', 'a task, not a question about the account'],
    ['book me a meeting for tuesday', 'a task'],
    ['tell me a joke', 'chit-chat'],
  ])('leaves a genuine refusal alone: %s (%s)', (text) => {
    const r = guardRefusal('unsupported_request', text, 'Williams Collective');
    expect(r.overridden).toBe(false);
    expect(r.intent).toBe('unsupported_request');
  });

  it.each([
    'what is the price of bitcoin',
    'whats the price of a tesla model 3',
    'what are the best selling cars in europe',
    'can you book a return flight to dublin',
  ])('does not hijack an off-topic question that borrows the vocabulary: %s', (text) => {
    // a guard checking the topic alone overrides every one of these, and the model refuses them correctly
    const r = guardRefusal('unsupported_request', text, 'Williams Collective');
    expect(r.overridden).toBe(false);
    expect(r.intent).toBe('unsupported_request');
  });

  it('leaves a refusal alone when no account is in play', () => {
    // without a customer there is nothing for "their margin" to refer to
    const r = guardRefusal('unsupported_request', 'what is their gross margin', null);
    expect(r.overridden).toBe(false);
  });

  it.each<IntentName>(['pricing', 'revenue_facts', 'item_facts', 'customer_briefing', 'clarification_required'])(
    'never touches a non-refusal intent (%s)',
    (intent) => {
      // the asymmetry is the point, the guard can turn a refusal into an answer and never an answer into something else
      const r = guardRefusal(intent, 'what is their gross margin', 'Williams Collective');
      expect(r.overridden).toBe(false);
      expect(r.intent).toBe(intent);
    },
  );
});

describe('the guard is wired into the classifier', () => {
  function state(active: CustomerRef | null): ConversationState {
    return {
      sessionId: 's',
      permissionScope: {
        tenantId: '1001',
        userId: 'u',
        displayName: 'D',
        roles: [],
        custIds: [1],
        allowedCategories: [],
      },
      activeCustomer: active,
      activeCategory: null,
      activeRegion: null,
      activePeriod: null,
      lastIntent: null,
      lastBundle: null,
      pendingClarification: null,
      pendingFollowUp: null,
      pendingMore: null,
      pendingPage: null,
      pendingDetail: null,
      clarifyStreak: 0,
      updatedAt: '2026-07-26T00:00:00.000Z',
    };
  }

  // a model that always refuses, standing in for the flake
  const refusingLlm: LlmProvider = {
    classify: (_input: ClassifyInput) =>
      Promise.resolve({
        intent: 'unsupported_request',
        confidence: 0.95,
        entities: { customerName: null, productName: null, period: null, region: null },
        missingRequiredFields: [],
        requiresClarification: false,
        clarificationQuestion: null,
        candidateIntents: [],
        recommendedTool: null,
      } as Classification),
    industry: async () => ({ spoken: 'x', written: 'x' }),
    lineForApplication: async () => ({ application: null, groups: [] }),
    recommend: () => Promise.reject(new Error('refused')),
    generate: () => Promise.reject(new Error('not used')),
  };

  it('turns a refused margin question into pricing when a customer is active', async () => {
    const svc = new ClassificationService(refusingLlm);
    const turn = await svc.classify('what is their gross margin', state(williams));
    expect(turn.classification.intent).toBe('pricing');
    // confidence is capped, since this is a rescue and the model was not confident
    expect(turn.classification.confidence).toBeLessThanOrEqual(0.5);
    expect(turn.customerName).toBe('Williams Collective');
  });

  it('leaves the refusal standing when the question is genuinely off topic', async () => {
    const svc = new ClassificationService(refusingLlm);
    const turn = await svc.classify('what is the capital of France', state(williams));
    expect(turn.classification.intent).toBe('unsupported_request');
  });
});

describe('a whole-book question refused for its phrasing', () => {
  // on gpt-4o-mini "what are my accounts" routes and "list my accounts" can come back unsupported_request at confidence 0
  it.each([
    'give me a list of my accounts.',
    'list my accounts',
    'who are my accounts',
    'show me all of my customers',
    'run through my book',
  ])('rescues it to the plain list: %s', (text) => {
    const r = guardRefusal('unsupported_request', text, null);
    expect(r.overridden).toBe(true);
    expect(r.intent).toBe('portfolio');
    expect(r.portfolioView).toBe('assignments');
  });

  it.each([
    ['which of my accounts are falling the most', 'declines'],
    ['my customers I should target', 'opportunity'],
    ['what types of customer are in my book', 'type_mix'],
  ])('reads the view the question was after: %s', (text, view) => {
    const r = guardRefusal('unsupported_request', text, null);
    expect(r.overridden).toBe(true);
    expect(r.portfolioView).toBe(view);
  });

  it.each([
    'email my accounts the new price list',
    'send my customers a newsletter',
    'schedule a call with my accounts',
    'book a meeting with my accounts',
    'add a customer to my book',
  ])('leaves a task refused rather than turning it into a lookup: %s', (text) => {
    const r = guardRefusal('unsupported_request', text, null);
    expect(r.overridden).toBe(false);
    expect(r.intent).toBe('unsupported_request');
  });

  it.each(['what is the capital of France', 'how do I bake a cake', 'what is the price of bitcoin', 'list the planets'])(
    'leaves a question that is not about their book alone: %s',
    (text) => {
      const r = guardRefusal('unsupported_request', text, null);
      expect(r.overridden).toBe(false);
    },
  );

  it('never rescues an intent the model did not refuse', () => {
    // the asymmetry has to hold on this branch too, or a correct routing decision gets overwritten
    const r = guardRefusal('portfolio', 'list my accounts', null);
    expect(r.overridden).toBe(false);
    expect(r.portfolioView).toBeUndefined();
  });
});
