import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { FollowUp } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// more runs the views not yet given, so an item list already answered never comes again, whatever the classifier sent or which half of a turn it was

const TOP = 'top items by sales';
const STOPPED = 'items they used to buy and have not bought in the last six months';

// the live classifier can leave the view of a plain top items question empty, which the item list reads as the top list
class TopWithNoView extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return c.intent === 'item_facts' && c.itemView === 'top' ? { ...c, itemView: undefined } : c;
  }
}

// the live classifier sends null for every field it leaves unused
class UnusedAsNull extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const none = null as unknown as undefined;
    return {
      ...c,
      itemView: c.itemView ?? none,
      focus: c.focus ?? none,
      groupView: c.groupView ?? none,
      groupFilter: c.groupFilter ?? none,
    };
  }
}

// two item lists asked in one breath come back as one item_facts call with the second in alsoAsked
class TopThenStopped extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (!/have any fallen away/.test(req.text)) return c;
    const stopped: FollowUp = { intent: 'item_facts', itemView: 'lapsed' };
    return { ...c, intent: 'item_facts', itemView: 'top', requiresClarification: false, alsoAsked: [stopped] };
  }
}

async function more(llm: FakeLlmProvider, first: string[], times: number): Promise<{ first: string[]; more: string[] }> {
  const p = pipeline({ classifierLlm: llm, data: new MockDataProvider() });
  const session = randomUUID();
  const said: string[] = [];
  for (const [i, q] of first.entries()) said.push((await p.run(session, scopeFromToken('dana'), q, `a${i}`)).answer?.written ?? '');
  const after: string[] = [];
  for (let i = 0; i < times; i++)
    after.push((await p.run(session, scopeFromToken('dana'), 'give me more information', `m${i}`)).answer?.written ?? '');
  return { first: said, more: after };
}

describe('more after an item list', () => {
  it('never gives the top items again when the classifier left their view empty', async () => {
    const r = await more(
      new TopWithNoView(),
      ["What are Williams Collective's top items?", 'which product groups are growing for Williams Collective'],
      3,
    );
    expect(r.first[0]).toContain(TOP);
    expect(r.more[0]).toContain(STOPPED);
    expect(r.more.filter((a) => a.includes(TOP))).toEqual([]);
  });

  it('never gives the top items again when the classifier sent null for the fields it left unused', async () => {
    const r = await more(
      new UnusedAsNull(),
      ["What are Williams Collective's top items?", 'which product groups are growing for Williams Collective'],
      3,
    );
    expect(r.first[0]).toContain(TOP);
    expect(r.more[0]).toContain(STOPPED);
    expect(r.more.filter((a) => a.includes(TOP))).toEqual([]);
  });

  it('never gives the second of two item lists asked in one breath again', async () => {
    const r = await more(new TopThenStopped(), ["What are Williams Collective's top items? have any fallen away?"], 3);
    expect(r.first[0]).toContain(TOP);
    expect(r.first[0]).toContain(STOPPED);
    expect(r.more.filter((a) => a.includes(STOPPED) || a.includes(TOP))).toEqual([]);
  });
});
