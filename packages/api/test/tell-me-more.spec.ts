import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksToGoDeeper, deeperViews, waysIn } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// "tell me more" with nothing held back goes into what the account has not been told yet, and a question asked again gets its answer again

class Counting extends FakeLlmProvider {
  calls = 0;
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    this.calls += 1;
    return super.classify(req);
  }
}

describe('tell me more after a briefing', () => {
  it('answers with two views not yet given, with no classifier call, and offers the rest', async () => {
    const llm = new Counting();
    const p = pipeline({ classifierLlm: llm });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const before = llm.calls;
    const r = await p.run(session, scopeFromToken('dana'), 'tell me more', 'c2');
    expect(llm.calls).toBe(before);
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetProductGroupPerformance');
    const written = r.answer?.written ?? '';
    expect(written).toContain('where their product mix has moved');
    expect(written).toContain('items they used to buy');
    expect(written).not.toContain('Annual sales are');
    expect(written).toMatch(/I can also go into where their margin is being squeezed or the product lines they buy nothing in\. Say yes/);
  });

  it('leaves margin and price out for a rep whose feed hides them', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('priya'), 'What should I talk to Williams Collective about?', 'c1');
    const r = await p.run(session, scopeFromToken('priya'), 'tell me more', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').not.toMatch(/margin is being squeezed|priced too low|where they earn least|where the price is short/i);
  });

  it('gives what it offered when asked for more again in other words, and never a view already given', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    await p.run(session, scopeFromToken('dana'), 'tell me more', 'c2');
    const r = await p.run(session, scopeFromToken('dana'), 'give me more information', 'c3');
    const written = r.answer?.written ?? '';
    expect(written).toContain('where they earn least');
    expect(written).toContain('product groups they buy nothing in');
    expect(written).not.toContain('where their product mix has moved');
    expect(written).not.toContain('Annual sales are');
  });

  it('offers the published record once every view of their figures has been given', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const tools: (string | null)[] = [];
    let last = null as Awaited<ReturnType<typeof p.run>> | null;
    for (let i = 0; i < 10 && last?.outcome !== 'clarify'; i++) {
      last = await p.run(session, scopeFromToken('dana'), 'more', `m${i}`);
      tools.push(last.tool);
    }
    expect(last?.outcome).toBe('clarify');
    expect(last?.clarificationQuestion).toBe(
      "I've been through everything their figures hold for Williams Collective. I can look up what's published about them, or go over any of it again.",
    );
    expect(last?.clarificationOptions).toEqual([
      'What can you find published about Williams Collective?',
      'Brief me on Williams Collective again',
    ]);
    expect(tools.filter(Boolean).length).toBeGreaterThanOrEqual(5);
  });

  // reading on through a list that was held back is whole-book-paging-typed.spec.ts, and still passes
  it('offers the other lists once a list across the book has been read whole', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    const first = await p.run(session, scopeFromToken('dana'), 'where are my largest accounts', 'c1');
    expect(first.tool).toBe('GetPortfolio');
    const r = await p.run(session, scopeFromToken('dana'), 'more', 'c2');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toContain('Who should I call first?');
  });
});

describe('the same answer asked for again', () => {
  it('gives it again, with no question first', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerBriefing');
    expect(r.clarificationQuestion ?? '').toBe('');
  });

  it('gives it again when the words ask for it again', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about again?', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerBriefing');
  });

  it('answers a top few ranked asked after the briefing, and answers it a second time', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const top = await p.run(session, scopeFromToken('dana'), 'Provide me with the top 5 opportunities for Williams Collective', 'c2');
    expect(top.outcome).toBe('answered');
    expect(top.tool).toBe('GetCustomerBriefing');
    const again = await p.run(session, scopeFromToken('dana'), 'Provide the top 5 opportunities for Williams Collective', 'c3');
    expect(again.outcome).toBe('answered');
    expect(again.tool).toBe('GetCustomerBriefing');
  });

  it('answers another account without asking', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'What should I talk to Hollis Partners about?', 'c2');
    expect(r.outcome).not.toBe('clarify');
    expect(r.tool).toBe('GetCustomerBriefing');
  });

  it('answers again when a period from a question in between is carried into the turn', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Hollis Partners about?', 'c1');
    await p.run(session, scopeFromToken('dana'), 'What were Williams Collective sales last year?', 'c2');
    const r = await p.run(session, scopeFromToken('dana'), 'What should I talk to Hollis Partners about?', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerBriefing');
  });

  it('answers what they stopped buying when more has just gone into it', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const more = await p.run(session, scopeFromToken('dana'), 'more', 'c2');
    expect(more.answer?.written ?? '').toContain('items they used to buy');
    const r = await p.run(session, scopeFromToken('dana'), 'What has Williams Collective stopped buying?', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerItems');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });
});

describe('"and X?" after a view of another account', () => {
  it('asks the same of X, where the model reads it as a briefing', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What has Williams Collective stopped buying?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'and Hollis Partners?', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Hollis Partners');
    expect(r.tool).toBe('GetCustomerItems');
  });

  it('answers it for X when X had it a few questions ago', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    for (const q of [
      'What should I talk to Hollis Partners about?',
      'more',
      'What were Williams Collective sales last year?',
      'What has Williams Collective stopped buying?',
    ])
      await p.run(session, scopeFromToken('dana'), q, randomUUID());
    const r = await p.run(session, scopeFromToken('dana'), 'and Hollis Partners?', 'c5');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerItems');
    expect(r.resolvedCustomerName).toBe('Hollis Partners');
  });

  it('leaves the model to read a follow-on naming no other account', async () => {
    const p = pipeline({ classifierLlm: new Counting() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What has Williams Collective stopped buying?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'and Williams Collective?', 'c2');
    expect(r.spans.map((s) => s.detail ?? '').join(' ')).not.toContain('asks what the turn before asked of');
  });

  it('takes the account in play named spaced its own way as no other account', async () => {
    class SpacesIt extends Counting {
      override async classify(input: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(input);
        return input.text === 'and over the last 90 days?'
          ? { ...c, entities: { ...c.entities, customerName: 'WILLIAMS  collective' } }
          : c;
      }
    }
    const p = pipeline({ classifierLlm: new SpacesIt() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What has Williams Collective stopped buying?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'and over the last 90 days?', 'c2');
    expect(r.spans.map((s) => s.detail ?? '').join(' ')).not.toContain('asks what the turn before asked of');
  });
});

describe('the words that ask for more', () => {
  it('reads the longer ways of asking for more', () => {
    for (const said of [
      'give me more information',
      'Give me more info on them',
      'tell me more about that',
      'tell me more about this customer',
      'anything else on them?',
      'what else should I know',
      'do you have any other information on this customer ?',
      'what other information do you have on them ?',
      'can you go deeper',
      'dig deeper please',
      'more details',
    ]) {
      expect(asksToGoDeeper(said), said).toBe(true);
    }
  });

  it('leaves a question naming something of its own to the router', () => {
    for (const said of ['tell me more about Greenheck', 'what else does Greenheck buy', 'give me more of the top items', 'more detail']) {
      expect(asksToGoDeeper(said), said).toBe(false);
    }
  });
});

describe('the ways offered', () => {
  it('never offers the kind of answer just given', () => {
    const after = waysIn('group_performance', 'X', true, false)!;
    expect(after.options.join(' ')).not.toContain('drove their growth');
  });

  it('offers other lists after a list across the book', () => {
    expect(waysIn('portfolio', null, true, false)?.options).toContain('Who should I call first?');
  });

  it('offers the source and what to do after an answer that holds them, and nothing where there is neither', () => {
    expect(waysIn('industry_knowledge', null, true, true)?.options).toEqual(['Where did that come from?', 'What do I do about it?']);
    expect(waysIn('industry_knowledge', null, true, false)).toBeNull();
    expect(waysIn(null, null, true, false)).toBeNull();
  });

  it('goes deeper only into views not yet read, the other reads of the account among them', () => {
    const views = deeperViews('customer_briefing', 'X', true, (v) => v.intent === 'item_facts' && v.itemView === 'lapsed')!;
    expect(views.map((v) => v.said)).not.toContain("what they've stopped buying");
    expect(views.map((v) => v.said)).toEqual(expect.arrayContaining(['what to lead with', 'what they order most often', 'their returns']));
    expect(views[0].said).toBe('which of their product groups grew and which fell');
    expect(deeperViews('portfolio', 'X', true, () => false)).toBeNull();
    expect(deeperViews('customer_briefing', null, true, () => false)).toBeNull();
  });
});
