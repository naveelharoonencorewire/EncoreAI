import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  asksAboutQuotes,
  CALL_FIRST_NOTE_QUOTES,
  daysOpen,
  SPOKEN_PORTFOLIO_VIEWS,
  SPOKEN_WHISPER_CATEGORIES,
  WHISPER_CATEGORIES,
} from '@nudge/shared';
import { quoteAmount, quoteDay, rankQuotes, quotesByAccount } from '../src/data/quotes';
import type { QuoteRow } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// an open quotes question reads the quotes feed, or it has nothing to answer from

const ASKED =
  'Find five open quotes that most need follow-up across United Electric Supply. Rank them using quote value, age, and whether matching order activity exists. Include customer, customer ID, quote value, quote date, days open, and your reason.';
const SENTENCE =
  'This account has an open quotation with Bittner Group in the amount of $5,147 created on 4/16/2025. Please confirm the project status.';

describe('open quotes are read from the words', () => {
  it('reads the long question and the plain ways of asking', () => {
    expect(asksAboutQuotes(ASKED)).toBe(true);
    expect(asksAboutQuotes('any open quotes for Williams Collective?')).toBe(true);
    expect(asksAboutQuotes('which quotations need chasing')).toBe(true);
    expect(asksAboutQuotes('show me my quotes')).toBe(true);
  });

  it('leaves a price the rep is quoting alone', () => {
    expect(asksAboutQuotes('what price should I quote them for wire')).toBe(false);
    expect(asksAboutQuotes('can you quote me their margin')).toBe(false);
    expect(asksAboutQuotes('take the pricing conversation before the next quote goes out')).toBe(false);
  });

  it('is never offered to the spoken model, so its tool lists did not move', () => {
    expect(WHISPER_CATEGORIES).toContain('Quotes');
    expect(SPOKEN_WHISPER_CATEGORIES).not.toContain('Quotes');
    expect(SPOKEN_PORTFOLIO_VIEWS).not.toContain('open_quotes');
  });
});

describe('a quote sentence', () => {
  it('gives its day and amount', () => {
    expect(quoteDay(SENTENCE)).toBe('2025-04-16');
    expect(quoteAmount(SENTENCE)).toBe(5147);
    expect(quoteDay('This account has an open quotation.')).toBeNull();
  });

  it('counts the days open to today, since nothing in the feed closes a quote', () => {
    expect(daysOpen('2025-04-16', new Date('2025-04-26T15:00:00Z'))).toBe(10);
    expect(daysOpen('2025-04-16', new Date('2025-04-01T00:00:00Z'))).toBe(0);
    expect(daysOpen('not a day')).toBeNull();
  });

  it('ranks largest first and totals each account once for the call list', () => {
    const q = (id: number, custId: number, value: number, quotedOn: string): QuoteRow => ({
      id,
      custId,
      name: `A${custId}`,
      value,
      quotedOn,
      text: '',
    });
    const quotes = [q(1, 10, 500, '2025-04-02'), q(2, 11, 900, '2025-04-03'), q(3, 10, 900, '2025-04-01')];
    expect(rankQuotes(quotes).map((r) => r.id)).toEqual([3, 2, 1]);
    const byAccount = quotesByAccount(quotes);
    expect(byAccount[0]).toMatchObject({ custId: 10, quotesOpen: 2, quoteValue: 1400 });
  });
});

describe('the answers', () => {
  it('lists the open quotes across the book, largest first, with the account number', async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), ASKED, 'c1');
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('## open quotes across your accounts');
    const rows = written.split('\n').filter((l) => l.startsWith('- '));
    expect(rows[0]).toContain('Williams Collective');
    expect(rows[0]).toContain('209245-03');
    expect(rows[0]).toContain('Quote value $52,520');
    expect(rows[0]).toContain('Quoted on 2025-04-13');
    expect(rows[0]).toContain('Days open');
    expect(rows[1]).toContain('Hollis Partners');
    // the question asks for matching order activity, which nothing in the feed can show, so the answer says how it ranked instead
    expect(written).toContain('Nothing in your data links a quote to an order, so these are ranked by quote value');
  });

  it("gives one account's own quote lines when the account is named", async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), 'what open quotes does Williams Collective have?', 'c1');
    expect(r.tool).toBe('GetWhispersByCategory');
    const written = r.answer?.written ?? '';
    expect(written).toContain('Peter Company');
    expect(written).toContain('Bittner Group');
    expect(written).not.toContain('Klinger Collective');
  });

  it('keeps the account in play when the follow up says them', async () => {
    const p = pipeline();
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'brief me on Hollis Partners', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'do they have any open quotes?', 'c2');
    expect(r.tool).toBe('GetWhispersByCategory');
    expect(r.answer?.written ?? '').toContain('Klinger Collective');
  });

  it('stays on the quotes when the next question picks one out of them, and not after something else', async () => {
    const p = pipeline();
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'what open quotes does Williams Collective have?', 'c1');
    const pick = await p.run(session, scopeFromToken('dana'), 'which one is the largest?', 'c2');
    expect(pick.tool).toBe('GetWhispersByCategory');
    expect(pick.answer?.written ?? '').toContain('Peter Company');
    await p.run(session, scopeFromToken('dana'), 'brief me on Williams Collective', 'c3');
    const later = await p.run(session, scopeFromToken('dana'), 'which one is the largest?', 'c4');
    expect(later.answer?.written ?? '').not.toContain('Peter Company');
  });

  it('weighs quotes as a fourth signal on the call list where their data holds them', async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), 'who should I call first today?', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain(CALL_FIRST_NOTE_QUOTES);
    expect(written).toMatch(/Signals \d of 4/);
  });
});
