import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksWhoToCallFirst, CALL_FIRST_NOTE, SPOKEN_PORTFOLIO_VIEWS } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { rankCallFirst } from '../src/data/call-first';
import type { PortfolioRow, QuoteRow } from '../src/data/data-provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked which three accounts to call first on four signals, the answer ranks three on the signals and not five on opportunity alone

const ASKED =
  'Which three United Electric Supply accounts should I call first today? Rank them using recent sales decline, open quotes, stopped-buying signals, and credible white-space. Show the evidence behind each choice.';

const row = (name: string, extra: Partial<PortfolioRow> = {}): PortfolioRow => ({
  name,
  rank: 0,
  currentSales: null,
  previousSales: null,
  change: null,
  opportunity: null,
  accounts: null,
  ...extra,
});

describe('who to call first is read from the words', () => {
  it('reads the long question and the plain ways of asking it', () => {
    expect(asksWhoToCallFirst(ASKED)).toBe(true);
    expect(asksWhoToCallFirst('who should I call today?')).toBe(true);
    expect(asksWhoToCallFirst('which of my customers should I visit this week')).toBe(true);
    expect(asksWhoToCallFirst('who are my largest accounts')).toBe(false);
    expect(asksWhoToCallFirst('what should I say when I call Williams Collective')).toBe(false);
  });

  it('is never offered to the spoken model', () => {
    expect(SPOKEN_PORTFOLIO_VIEWS).not.toContain('call_first');
  });
});

describe('the ranking', () => {
  it('puts an account on two lists above one at the top of a single list, and carries each reason', () => {
    const falling = [
      row('ALPHA', { change: -500_000, currentSales: 100, previousSales: 500_100 }),
      row('BRAVO', { change: -400_000, currentSales: 1, previousSales: 400_001 }),
    ];
    const stopped = [row('BRAVO', { previousSales: 90_000, group: 'WIRE', lastBought: '2025-01-02' })];
    const opportunity = [row('CHARLIE', { opportunity: 9_000_000 }), row('BRAVO', { opportunity: 1_000_000 })];
    const ranked = rankCallFirst(falling, stopped, opportunity, 3);
    expect(ranked.map((r) => r.name)).toEqual(['BRAVO', 'ALPHA', 'CHARLIE']);
    expect(ranked[0]).toMatchObject({ signals: 3, group: 'WIRE', groupBefore: 90_000, opportunity: 1_000_000, change: -400_000 });
  });

  it('keeps two accounts of one name apart when the reads carry their ids', () => {
    // two accounts can carry the same name, and joined on the name one would carry the other's stopped group
    const falling = [row('HATZEL AND BUEHLER (', { custId: 135575, change: -626_447, currentSales: 1_253_738, previousSales: 1_880_185 })];
    const stopped = [row('HATZEL AND BUEHLER (', { custId: 137080, previousSales: 222_778, group: 'Copper Building Wire-Xhhw-Str' })];
    const ranked = rankCallFirst(falling, stopped, [], 3);
    expect(ranked).toHaveLength(2);
    expect(ranked.every((r) => r.signals === 1)).toBe(true);
    expect(ranked.find((r) => r.custId === 135575)?.group).toBeUndefined();
  });
});

// a distributor that sends no quotes feed, which is every one but the demo data
class NoQuotesFeed extends MockDataProvider {
  override async getOpenQuotes(): Promise<QuoteRow[]> {
    return [];
  }
}

class ReadsOpportunity extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: 'opportunity',
      unsupportedTopic: 'across_accounts',
      entities: { ...c.entities, customerName: null },
    };
  }
}

describe('the answer', () => {
  it('names three accounts with the evidence behind each and says quotes are not a signal where there is no feed', async () => {
    const data = new NoQuotesFeed();
    const llm = new ReadsOpportunity();
    const p = pipeline({ llm, data });
    const r = await p.run(randomUUID(), scopeFromToken('dana'), ASKED, 'c1');
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('## the accounts to call first');
    expect(written).toContain('Signals ');
    expect(written).toContain(CALL_FIRST_NOTE);
    expect(written).toMatch(/Signals \d of 3/);
    expect(written).not.toContain("I don't have that across your accounts");
    expect((written.match(/^- /gm) ?? []).length).toBeLessThanOrEqual(3);
  });
});
