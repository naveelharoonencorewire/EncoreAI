import { describe, it, expect } from 'vitest';
import { asksBookReturns, asksWhoStopped } from '@nudge/shared';
import type { QuietRow } from '../src/data/data-provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// singleton is held with no answer layer row behind it, which is where an account that stopped buying usually sits
function scopeWithOneStopped(): ReturnType<typeof scopeFromToken> {
  const s = scopeFromToken('dana');
  return { ...s, custIds: s.custIds.filter((id) => id !== 184), unansweredCustIds: [184] };
}

// net sales of nothing or less in the year, as their platform counts it: a credit after the last real sale, and the year before bought
class OneStopped extends MockDataProvider {
  override async getQuietBetween(): Promise<QuietRow[]> {
    return [{ custId: 184, name: 'Singleton Company', onRecord: 30_000, inSpan: -10_000, before: 40_000, lastDay: '2024-05-15' }];
  }
}

describe('which accounts stopped buying is asked in words the model had no view for', () => {
  it('hears both questions and leaves an account question alone', () => {
    expect(asksWhoStopped('show me custmers that stopd buying stuff')).toBe(true);
    expect(asksWhoStopped('List five customers with exactly zero sales in the last 12 months, and show their last purchase date.')).toBe(
      true,
    );
    expect(asksWhoStopped('which accounts have stopped ordering from us')).toBe(true);
    expect(asksWhoStopped('Why did DYNALECTRIC stop buying those five items?')).toBe(false);
    expect(asksWhoStopped('what did they stop buying')).toBe(false);
  });
});

describe('which account returns the most is ranked from their returns, or said to be unrecorded', () => {
  it('hears a returns question across the book and not one about an account', () => {
    expect(asksBookReturns('Which account had the largest negative sales or returns amount in the last 12 months?')).toBe(true);
    expect(asksBookReturns('what are Williams Collective returns')).toBe(false);
  });

  it('ranks by returns rather than by the fall in sales', async () => {
    // asked for the largest returns, the accounts falling most year on year are the wrong answer
    const r = await pipeline().run(
      'r1',
      scopeFromToken('dana'),
      'Which account had the largest negative sales or returns amount in the last 12 months?',
      'c1',
    );
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').toContain('## accounts with the largest returns in the last 12 months');
    expect(r.answer?.written ?? '').toContain('Williams Collective (209245-03) - Returns in the last 12 months $12,500');
    expect(r.answer?.written ?? '').not.toContain('falling the most');
  });

  it('says none are recorded where the distributor loads none', async () => {
    const s = scopeFromToken('dana');
    const r = await pipeline().run(
      'r2',
      { ...s, custIds: s.custIds.filter((id) => id !== 1) },
      'Which account returned the most this year?',
      'c1',
    );
    expect(r.answer?.written ?? '').toMatch(/^I don't have any returns recorded against your \d+ accounts in the last 12 months\.$/);
  });
});

describe('the accounts that stopped buying are listed with when they last bought', () => {
  it('reads net sales of nothing or less off the ledger, not the accounts falling year on year', async () => {
    // asked who stopped buying, the accounts falling most are the wrong answer, since every one of them is still buying
    const data = new OneStopped();
    const tools = router(data);
    const result = await tools.runPortfolio({ scope: scopeWithOneStopped(), view: 'stopped' });
    expect(result.entries.map((e) => e.name)).toEqual(['Singleton Company']);
    expect(result.entries[0].facts.map((f) => f.label)).toEqual([
      'Sales the 12 months before',
      'Net sales in that time, after credits that outweigh what they bought',
      'Last bought',
    ]);
  });

  it('leaves out an account that never bought in the year before, however quiet', async () => {
    class LongGone extends MockDataProvider {
      override async getQuietBetween(): Promise<QuietRow[]> {
        return [{ custId: 184, name: 'Singleton Company', onRecord: 9_000, inSpan: 0, before: 0, lastDay: '2021-03-01' }];
      }
    }
    const result = await router(new LongGone()).runPortfolio({
      scope: scopeWithOneStopped(),
      view: 'stopped',
    });
    expect(result.entries).toEqual([]);
  });

  it('answers the question through the pipeline with that list', async () => {
    const data = new OneStopped();
    const p = pipeline({ data });
    const r = await p.run('s1', scopeWithOneStopped(), 'show me custmers that stopd buying stuff', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').toContain('## accounts with no sales in the last 12 months');
    expect(r.answer?.written ?? '').toContain('Singleton Company');
    expect(r.answer?.written ?? '').toContain('Last bought');
    expect(r.answer?.written ?? '').not.toContain('falling the most');
  });

  it('never states the count of accounts without figures as the number that stopped', () => {
    // some held without figures have no ledger history at all, so their count overstates how many stopped
    const said = new AnswerGenerationService(new FakeLlmProvider())
      .portfolio({
        view: 'stopped',
        entries: [{ name: 'PRIME SOLAR USA LLC', rank: 1, facts: [] }],
        accountsConsidered: 3221,
        accountsWithoutData: 0,
        startAt: 1,
        nextStartAt: 6,
        asOf: 'March 2026',
        partial: true,
      })
      .factualClaims.filter((c) => c.startsWith('Showing'))
      .join(' ');
    expect(said).not.toContain('3221');
    expect(said).toContain('Say more for the next few.');
  });

  it('says so when every account held is still buying', async () => {
    const data = new MockDataProvider();
    const tools = router(data);
    const result = await tools.runPortfolio({ scope: scopeFromToken('dana'), view: 'stopped' });
    const said = new AnswerGenerationService(new FakeLlmProvider()).portfolio(result).written;
    expect(said).toContain('bought something in the last 12 months');
  });
});
