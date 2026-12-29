import { describe, it, expect } from 'vitest';
import { listFollowUp, pickFrom, byYear, withoutTop, withPickNamed } from '@nudge/shared';
import type { Classification, HeldLists, PortfolioEntry } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

function entry(name: string, now: number, before: number, rank: number): PortfolioEntry {
  return {
    name,
    rank,
    facts: [
      { key: 'sales_this_year', label: 'Sales in the last 12 months', value: now, display: `$${now}` },
      { key: 'sales_previous_year', label: 'Sales previous year', value: before, display: `$${before}` },
    ],
  };
}

// a top five where only VARCO/MAC is down on the year
const TOP_FIVE = [
  entry('POWER SOLUTIONS LLC', 60700824, 30636417, 5),
  entry('DYNALECTRIC COMPANY', 15540559, 10980819, 4),
  entry('BYERS INDUSTRIAL SER', 10324260, 3412669, 3),
  entry('VARCO/MAC ELECTRICAL', 6547185, 9697380, 2),
  entry('J.E. RICHARDS INC.', 6170628, 1338336, 1),
];

describe('a follow-up on the list just shown is read from the words', () => {
  it('hears the follow-ups a rep chains on a list', () => {
    expect(listFollowUp('Now keep only the ones whose sales declined versus the prior 12 months.')).toEqual({
      kind: 'filter',
      direction: 'down',
    });
    expect(listFollowUp('Compare the second one to its previous year and show the percentage change.')).toEqual({ kind: 'pick', index: 2 });
    expect(listFollowUp('Remove the largest customer from the original list and rerank the remaining four.')).toEqual({ kind: 'drop_top' });
    expect(listFollowUp('just the ones that grew')).toEqual({ kind: 'filter', direction: 'up' });
    expect(listFollowUp('tell me about number 3')).toEqual({ kind: 'pick', index: 3 });
    expect(listFollowUp('what about the last one')).toEqual({ kind: 'pick', index: -1 });
  });

  it('leaves an ordinary question alone', () => {
    expect(listFollowUp('What about its order count and average order value over the same periods?')).toBeNull();
    expect(listFollowUp('Which accounts are down year on year?')).toBeNull();
    expect(listFollowUp('What were their sales in the second quarter?')).toBeNull();
  });
});

describe('the list held is filtered, picked from and reranked without a new read', () => {
  const held: HeldLists = {
    original: { view: 'largest', group: null, entries: TOP_FIVE },
    shown: { view: 'largest', group: null, entries: TOP_FIVE },
  };

  it('keeps the ones down on the year by their own two figures', () => {
    expect(byYear(TOP_FIVE, 'down')?.map((e) => e.name)).toEqual(['VARCO/MAC ELECTRICAL']);
    expect(byYear(TOP_FIVE, 'up')?.length).toBe(4);
  });

  it('picks from the list shown, or the original when the one shown is too short', () => {
    expect(pickFrom(held, 2)?.name).toBe('DYNALECTRIC COMPANY');
    const afterFilter: HeldLists = { ...held, shown: { ...held.shown, entries: [TOP_FIVE[3]] } };
    // filtered to one account, asking for the second needs the original list
    expect(pickFrom(afterFilter, 2)?.name).toBe('DYNALECTRIC COMPANY');
    expect(pickFrom(afterFilter, 1)?.name).toBe('VARCO/MAC ELECTRICAL');
    expect(pickFrom(held, -1)?.name).toBe('J.E. RICHARDS INC.');
    expect(pickFrom(held, 9)).toBeNull();
  });

  it('drops the top of the original and keeps the order of the rest', () => {
    expect(withoutTop(TOP_FIVE).map((e) => e.name)).toEqual([
      'DYNALECTRIC COMPANY',
      'BYERS INDUSTRIAL SER',
      'VARCO/MAC ELECTRICAL',
      'J.E. RICHARDS INC.',
    ]);
  });
});

describe('a follow-up chain runs through the pipeline', () => {
  it('filters, picks and reranks the list it just showed', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    const first = await p.run('l1', scope, 'Who are my largest customers?', 'c1');
    expect(first.tool).toBe('GetPortfolio');
    const shown = first.answer?.written ?? '';

    const kept = await p.run('l1', scope, 'Now keep only the ones whose sales declined versus the prior 12 months.', 'c2');
    expect(kept.outcome).not.toBe('clarify');
    expect(kept.answer?.written ?? '').toMatch(/^## of those \d+, the ones down on last year/);

    const second = await p.run('l1', scope, 'Compare the second one to its previous year and show the percentage change.', 'c3');
    expect(second.outcome).not.toBe('clarify');
    expect(second.resolvedCustomerName).not.toBeNull();
    expect(shown).toContain(String(second.resolvedCustomerName));

    const reranked = await p.run('l1', scope, 'Remove the largest customer from the original list and rerank the remaining.', 'c4');
    expect(reranked.answer?.written ?? '').toMatch(/^## the rest of that list, without/);
    expect(reranked.answer?.written ?? '').toMatch(/\n1\. /);
  });

  it('asks the question again with the account named when the model could not read it, and adds no gap to a rerank', async () => {
    // "the second one" comes back as a briefing when the model has no account to read the question against
    class NoListInSight extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        if (/the second one/i.test(req.text))
          return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: null } };
        if (/previous year/i.test(req.text)) return { ...c, intent: 'trend_facts', requiresClarification: false };
        if (/rerank/i.test(req.text)) return { ...c, intent: 'unsupported_request', unsupportedTopic: 'across_accounts' };
        return c;
      }
    }
    const llm = new NoListInSight();
    const p = pipeline({ llm });
    const scope = scopeFromToken('dana');
    await p.run('l3', scope, 'Who are my largest customers?', 'c1');
    const second = await p.run('l3', scope, 'Compare the second one to its previous year and show the percentage change.', 'c2');
    expect(second.intent).toBe('trend_facts');
    const reranked = await p.run('l3', scope, 'Remove the largest customer from the original list and rerank the remaining.', 'c3');
    expect(reranked.answer?.written ?? '').not.toContain("I don't have that across your accounts");
  });

  it('puts the account where the rep pointed at it', () => {
    expect(withPickNamed('Compare the second one to its previous year.', 'DYNALECTRIC COMPANY')).toBe(
      'Compare DYNALECTRIC COMPANY to its previous year.',
    );
  });

  it('does nothing without a list to follow', async () => {
    const r = await pipeline().run(
      'l2',
      scopeFromToken('dana'),
      'Now keep only the ones whose sales declined versus the prior 12 months.',
      'c1',
    );
    expect(r.answer?.written ?? '').not.toMatch(/^## of those/);
  });
});
