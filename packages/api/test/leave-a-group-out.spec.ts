import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { leftOutOfTheList, shownGroupNamed } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { movedEnough } from '../src/tools/group-tools';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { pipeline } from './support/pipeline';

// "ignore lubricants" after the groups that grew and fell is the same list without lubricants, and a group moving by a few dollars stays off it

class Drift extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'group_performance',
      groupView: 'drift',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

class NotAGroupQuestion extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'unsupported_request',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
    };
  }
}

describe('what to leave out is read from the words', () => {
  it.each([
    ['Ignore lubricants', 'lubricants'],
    ['leave out the Lighting', 'Lighting'],
    ['ok, drop tools from that list', 'tools'],
    ['without power gen', 'power gen'],
  ])('%s', (text, words) => {
    expect(leftOutOfTheList(text)).toBe(words);
  });

  it('reads nothing from a question', () => {
    expect(leftOutOfTheList('which groups grew most')).toBeNull();
  });

  it('lands on the group shown, whole, singular or by its start', () => {
    const shown = ['Lighting', 'Lubricants', 'Power Generation'];
    expect(shownGroupNamed(shown, 'lubricant')).toBe('Lubricants');
    expect(shownGroupNamed(shown, 'power gen')).toBe('Power Generation');
    expect(shownGroupNamed(shown, 'plumbing')).toBeNull();
  });
});

describe('the list again without the group', () => {
  it('gives the same view without it, from the list just shown, and not from general knowledge', async () => {
    const state = new ConversationStateStore();
    const scope = scopeFromToken('dana');
    const session = randomUUID();
    const first = await pipeline({ classifierLlm: new Drift(), state }).run(
      session,
      scope,
      "Which of Williams Collective's product groups drove their growth and which declined?",
      'c1',
    );
    expect(first.tool).toBe('GetProductGroupPerformance');
    expect(first.answer?.written).toContain('Lighting');
    const r = await pipeline({ classifierLlm: new NotAGroupQuestion(), state }).run(session, scope, 'Ignore lighting', 'c1');
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.intent).toBe('group_performance');
    const w = r.answer?.written ?? '';
    expect(w).toContain('Here it is without Lighting.');
    expect(w.replace('Here it is without Lighting.', '')).not.toContain('Lighting');
    expect(w).toContain('Plumbing Supplies');
  });

  it('says a group the list already left out for moving too little is out of it, with no new question', async () => {
    const state = new ConversationStateStore();
    const scope = scopeFromToken('dana');
    const session = randomUUID();
    const first = await pipeline({ classifierLlm: new Drift(), state }).run(
      session,
      scope,
      "Which of Williams Collective's product groups drove their growth and which declined?",
      'c1',
    );
    expect(first.answer?.written).not.toContain('Tools');
    const r = await pipeline({ classifierLlm: new NotAGroupQuestion(), state }).run(session, scope, 'Ignore tools', 'c1');
    expect(r.intent).toBe('group_performance');
    expect(r.answer?.written).toBe("Tools is already out of that list: it moved by under 1% of Williams Collective's sales.");
  });
});

// seven groups rising by more than 1% of their sales, so the two smallest rises are cut by the cap of five
class SevenRises extends MockDataProvider {
  override async getGroupPerformance(): Promise<GroupPerformanceRow[]> {
    const names = ['Lighting', 'Plumbing Supplies', 'Control', 'Enclosures', 'Electronics', 'Machinery', 'Wire Management'];
    return names.map((name, i) => ({
      name,
      sales: 100_000,
      costs: null,
      grossProfit: null,
      items: null,
      currentYear: 100_000,
      previousYear: 50_000 + i * 5_000,
    }));
  }
}

describe('leaving out a group the list never showed', () => {
  async function afterTheList(data?: MockDataProvider) {
    const state = new ConversationStateStore();
    const scope = scopeFromToken('dana');
    const session = randomUUID();
    const first = await pipeline({ classifierLlm: new Drift(), state, data }).run(
      session,
      scope,
      "Which of Williams Collective's product groups drove their growth and which declined?",
      'c1',
    );
    expect(first.tool).toBe('GetProductGroupPerformance');
    return (text: string) => pipeline({ classifierLlm: new NotAGroupQuestion(), state, data }).run(session, scope, text, 'c2');
  }

  it('says a group they have that the cap left off is not among those that moved most', async () => {
    const reply = await afterTheList(new SevenRises());
    const r = await reply('ignore wire management');
    expect(r.intent).toBe('group_performance');
    expect(r.answer?.written).toBe("Wire Management isn't in that list: it isn't among the five that moved most.");
  });

  it('says a group of the distributor they bought none of is not in the list', async () => {
    const reply = await afterTheList();
    const r = await reply('ignore fasteners');
    expect(r.intent).toBe('group_performance');
    expect(r.answer?.written).toBe("Williams Collective bought no Fasteners over the last two years, so it isn't in that list.");
  });

  it('leaves words that are none of the distributor groups to the classifier', async () => {
    const reply = await afterTheList();
    const r = await reply('ignore the weather');
    expect(r.answer?.written ?? '').not.toMatch(/isn't in that list|bought no/);
  });
});

describe('a group moving by a few dollars', () => {
  const g = (name: string, sales: number, changeValue: number) => ({ name, sales, changeValue }) as never;

  it('is left off the grew and fell lists when it moved by under 1% of their sales', () => {
    const all = [
      g('Lighting', 17_151, 2_810),
      g('Cleaning Equipment', 12, 12),
      g('Lubricants', 0, -20),
      g('Power Generation', 11_033, -1_526),
    ];
    expect(movedEnough(all, all).map((x: { name: string }) => x.name)).toEqual(['Lighting', 'Power Generation']);
  });

  it('keeps the list when every group moved by less than that', () => {
    const all = [g('Tools', 10_000, 5), g('Lubricants', 5_000, -3)];
    expect(movedEnough(all, all)).toHaveLength(2);
  });
});
