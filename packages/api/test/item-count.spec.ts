import { describe, it, expect } from 'vitest';
import type { AccountItem, Classification, ItemSort } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { buildItem } from '../src/data/item-facts';
import { groupNamedIn } from '../src/data/portfolio-group';
import { pipeline } from './support/pipeline';

// a count in the words is how many items the rep asked to see, and the list never runs past it

class TenItems extends MockDataProvider {
  override async getItems(_custId: number, limit: number, _sort: ItemSort): Promise<AccountItem[]> {
    return Array.from({ length: Math.min(limit, 10) }, (_, i) =>
      buildItem({
        productCategory: 'Wire',
        itemCode: `CODE-${i}`,
        itemDescription: null,
        annualSales: 1_000 - i,
        annualQty: 10,
        annualInvoices: 2,
        annualGpRate: 0.1,
      }),
    );
  }
}

class ItemTurn extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'item_facts',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { customerName: null, productName: null, period: null, region: null },
    } as Classification;
  }
}

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

async function ask(text: string) {
  const store = new ConversationStateStore();
  const p = pipeline({ llm: new ItemTurn(), data: new TenItems(), state: store });
  const session = `s${Math.random()}`;
  const state = store.getOrCreate(session, scope);
  state.restoreTried = true;
  state.activeCustomer = williams;
  return p.run(session, scope, text, 'c1');
}

const shown = (written: string | undefined): string[] =>
  (written ?? '').match(/CODE-\d+/g)?.filter((c, i, all) => all.indexOf(c) === i) ?? [];

describe('a count in the words sets how many items are shown', () => {
  it('shows three items for "the top three items" and says nothing about a cut list', async () => {
    const r = await ask('Show me the top three items for them.');
    expect(shown(r.answer?.written)).toEqual(['CODE-0', 'CODE-1', 'CODE-2']);
    expect(r.listNotice ?? null).toBeNull();
  });

  it('reads a digit as well', async () => {
    const r = await ask('What are their top 2 items?');
    expect(shown(r.answer?.written)).toEqual(['CODE-0', 'CODE-1']);
  });

  it('keeps five and the capped notice when no count is asked, or more than five', async () => {
    for (const text of ['What are their top items?', 'Show me their top ten items.']) {
      const r = await ask(text);
      expect(shown(r.answer?.written)).toHaveLength(5);
      expect(r.listNotice).toBeTruthy();
    }
  });
});

// real group names, where a short one is a code or an ordinary word
const GROUPS = ['WIRE', 'LTNG', 'Tape', 'WILL', 'EVER', 'Lighting Controls', 'Lighting'];

describe('a group name shorter than five letters is read only as the group writes it', () => {
  it('finds WIRE when the words carry it in capitals, as "that group" is rewritten', () => {
    expect(groupNamedIn(GROUPS, 'Show me the top three items in WIRE for them.')).toBe('WIRE');
    expect(groupNamedIn(GROUPS, 'Top items in Tape?')).toBe('Tape');
  });

  it('never reads an ordinary word as a short group', () => {
    expect(groupNamedIn(GROUPS, 'Will they ever buy more of their top items?')).toBeNull();
    expect(groupNamedIn(GROUPS, 'Which items will they reorder?')).toBeNull();
  });

  it('keeps reading longer names in any case', () => {
    expect(groupNamedIn(GROUPS, 'top items in lighting controls')).toBe('Lighting Controls');
  });
});
