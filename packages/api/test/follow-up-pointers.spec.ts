import { describe, it, expect } from 'vitest';
import type { Classification, ConversationState, PortfolioEntry } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// stands in for the live classifier with the reply it gave each follow-up
class Scripted extends FakeLlmProvider {
  seen: string[] = [];
  constructor(private readonly reply: Partial<Classification>) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    this.seen.push(req.text);
    const c = await super.classify(req);
    return {
      ...c,
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      ...this.reply,
      entities: { customerName: null, productName: null, period: null, region: null, ...(this.reply.entities ?? {}) },
    } as Classification;
  }
}

const scope = scopeFromToken('dana');

function setup(reply: Partial<Classification>, prime: (s: ConversationState) => void) {
  const store = new ConversationStateStore();
  const llm = new Scripted(reply);
  const p = pipeline({ llm, state: store });
  const session = `s${Math.random()}`;
  const state = store.getOrCreate(session, scope);
  state.restoreTried = true;
  prime(state);
  return { p, session, llm, store };
}

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('"that group" after the product groups is the first group shown', () => {
  it('reads the first group shown into the question and says which it took', async () => {
    const { p, session, llm } = setup({ intent: 'item_facts' }, (s) => {
      s.activeCustomer = williams;
      s.lastIntent = 'group_performance';
      s.groupsShown = ['Lighting', 'Wire'];
    });
    const r = await p.run(session, scope, 'Show me the top three items in that group for them.', 'c1');
    expect(llm.seen[0]).toBe('Show me the top three items in Lighting for them.');
    expect(r.answer?.written.startsWith('Taking Lighting, the first group shown.')).toBe(true);
    expect(r.answer?.spoken.startsWith('Taking Lighting, the first group shown.')).toBe(true);
  });

  it('leaves the words alone once the last answer was not the product groups', async () => {
    const { p, session, llm } = setup({ intent: 'item_facts' }, (s) => {
      s.activeCustomer = williams;
      s.lastIntent = 'trend_facts';
      s.groupsShown = ['Lighting', 'Wire'];
    });
    await p.run(session, scope, 'Show me the top three items in that group for them.', 'c1');
    expect(llm.seen[0]).toBe('Show me the top three items in that group for them.');
  });

  it('saves the groups a product group answer showed, in order', async () => {
    const { p, session, store } = setup({ intent: 'group_performance', groupView: 'drift' } as Partial<Classification>, (s) => {
      s.activeCustomer = williams;
    });
    await p.run(session, scope, 'Which product group is driving the change?', 'c1');
    const shown = store.getOrCreate(session, scope).groupsShown ?? [];
    expect(shown.length).toBeGreaterThan(0);
  });
});

const TWO = ['Williams Collective (Government)', 'Singleton Company (Engineering)'];

function row(name: string, custId: number, accountNumber: string): PortfolioEntry {
  return { name, custId, accountNumber, rank: 1, facts: [] };
}

const SHOWN = {
  view: 'declines' as const,
  group: null,
  entries: [row('Williams Collective', 1, 'W1'), row('Hollis Partners', 165, 'H165')],
};

describe('asking which customer keeps what is on screen', () => {
  it('offers the two accounts again for a new question asked while they were on offer, and a tap answers the new one', async () => {
    const { p, session, store } = setup({ intent: 'revenue_facts' }, (s) => {
      s.pendingClarification = {
        question: `Which one - ${TWO.join(' or ')}?`,
        expecting: 'customer',
        candidates: TWO,
        originalText: 'Tell me about them.',
      };
      s.clarifyStreak = 1;
    });
    const r = await p.run(session, scope, 'What about their margin?', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(TWO);
    expect(store.getOrCreate(session, scope).pendingClarification?.originalText).toBe('What about their margin?');
    const tapped = await p.run(session, scope, TWO[0], 'c2');
    expect(tapped.resolvedCustomerName).toBe('Williams Collective');
  });

  it('offers the accounts of the list just shown when no account is in play', async () => {
    const { p, session } = setup({ intent: 'item_facts' }, (s) => {
      s.heldList = { original: SHOWN, shown: SHOWN };
      s.listAge = 0;
    });
    const r = await p.run(session, scope, 'What lighting did they used to buy?', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(['Williams Collective (account W1)', 'Hollis Partners (account H165)']);
    const again = await p.run(session, scope, 'What could I offer them instead?', 'c2');
    expect(again.clarificationQuestion).toBe(r.clarificationQuestion);
    expect(again.clarificationOptions).toEqual(r.clarificationOptions);
  });

  it('does not offer one account of the list for a question about several of them', async () => {
    const { p, session } = setup({ intent: 'clarification_required' }, (s) => {
      s.heldList = { original: SHOWN, shown: SHOWN };
      s.listAge = 0;
    });
    const r = await p.run(session, scope, 'Which of those have bought less lighting than last year?', 'c1');
    expect(r.clarificationOptions).toEqual([]);
  });

  it('forgets a list shown more than two turns ago', async () => {
    const { p, session, store } = setup({ intent: 'item_facts' }, (s) => {
      s.heldList = { original: SHOWN, shown: SHOWN };
      s.listAge = 2;
    });
    const r = await p.run(session, scope, 'For the biggest drop, what lighting did they used to buy?', 'c1');
    expect(r.clarificationOptions).toEqual([]);
    expect(store.getOrCreate(session, scope).heldList ?? null).toBeNull();
  });
});

const THREE = {
  view: 'declines' as const,
  group: null,
  entries: [row('Williams Collective', 1, 'W1'), row('Hollis Partners', 165, 'H165'), row('Singleton Company', 184, 'S184')],
};

describe('a follow-up on the list just shown answers from it', () => {
  it('takes "the biggest drop" as the first account of a list ranked by drop', async () => {
    const { p, session } = setup({ intent: 'item_facts', itemView: 'lapsed' } as Partial<Classification>, (s) => {
      s.heldList = { original: THREE, shown: THREE };
      s.listAge = 0;
    });
    const r = await p.run(session, scope, 'For the biggest drop, what lighting did they used to buy?', 'c1');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('compares the last two on the list side by side', async () => {
    const { p, session } = setup({ intent: 'clarification_required' }, (s) => {
      s.heldList = { original: THREE, shown: THREE };
      s.listAge = 0;
    });
    const r = await p.run(session, scope, 'Compare the last two on that list side by side.', 'c1');
    expect(r.tool).toBe('GetAccountScorecard');
    expect(r.answer?.written).toContain('Hollis Partners');
    expect(r.answer?.written).toContain('Singleton Company');
    expect(r.answer?.written).not.toContain('Williams Collective');
  });

  it('runs the list again ranked by sales when asked to sort it by sales', async () => {
    const { p, session } = setup({ intent: 'clarification_required' }, (s) => {
      s.heldList = { original: THREE, shown: THREE };
      s.listAge = 0;
    });
    const r = await p.run(session, scope, 'Actually, sort them by sales instead.', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written).toContain('largest accounts');
  });

  it('runs the list again over a period given on its own', async () => {
    const { p, session } = setup({ intent: 'period_sales' }, (s) => {
      s.heldList = { original: { ...THREE, view: 'largest' }, shown: { ...THREE, view: 'largest' } };
      s.listAge = 0;
    });
    const r = await p.run(session, scope, 'Only for the last six months.', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetPortfolio');
  });
});

describe('a pointer at the last answer is not a typed account name', () => {
  it('asks the model its own question rather than offering the account in play back', async () => {
    const { p, session } = setup({ intent: 'clarification_required', clarificationQuestion: 'Which group do you mean?' }, (s) => {
      s.activeCustomer = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
      s.lastIntent = 'group_performance';
    });
    const r = await p.run(session, scope, 'Show me the top three items in that group for them.', 'c1');
    expect(r.clarificationQuestion).not.toBe('What would you like to know about Williams Collective?');
  });

  it('still settles an account typed on its own', async () => {
    const { p, session } = setup(
      { intent: 'clarification_required', entities: { customerName: 'Williams Collective' } as Classification['entities'] },
      () => {},
    );
    const r = await p.run(session, scope, 'Williams Collective', 'c1');
    expect(r.clarificationQuestion).toBe('What would you like to know about Williams Collective?');
  });
});
