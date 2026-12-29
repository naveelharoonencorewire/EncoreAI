import type { PortfolioRow, QuoteRow } from './data-provider';

// the channel their quotes feed writes to, the only one under the Quotes category
export const QUOTES_CHANNEL = 200;

// their sentence dates a quote as month, day, year and nothing else in the feed carries the day
const CREATED_ON = /\bcreated\s+on\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\b/i;

export function quoteDay(text: string): string | null {
  const m = CREATED_ON.exec(String(text ?? ''));
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${m[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const AMOUNT = /\bamount\s+of\s+\$([\d,]+(?:\.\d+)?)/i;

export function quoteAmount(text: string): number | null {
  const m = AMOUNT.exec(String(text ?? ''));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function rankQuotes(quotes: readonly QuoteRow[]): QuoteRow[] {
  return [...quotes].sort(
    (a, b) => (b.value ?? 0) - (a.value ?? 0) || String(a.quotedOn ?? '').localeCompare(String(b.quotedOn ?? '')) || a.id - b.id,
  );
}

export function quoteRow(q: QuoteRow): PortfolioRow {
  return {
    name: q.name,
    custId: q.custId,
    rank: q.value ?? 0,
    currentSales: null,
    previousSales: null,
    change: null,
    opportunity: null,
    accounts: null,
    quoteValue: q.value,
    quotedOn: q.quotedOn,
  };
}

export function quotesByAccount(quotes: readonly QuoteRow[]): PortfolioRow[] {
  const by = new Map<number, PortfolioRow>();
  for (const q of quotes) {
    const seen = by.get(q.custId) ?? {
      name: q.name,
      custId: q.custId,
      rank: 0,
      currentSales: null,
      previousSales: null,
      change: null,
      opportunity: null,
      accounts: null,
      quotesOpen: 0,
      quoteValue: 0,
    };
    seen.quotesOpen = (seen.quotesOpen ?? 0) + 1;
    seen.quoteValue = (seen.quoteValue ?? 0) + (q.value ?? 0);
    seen.rank = seen.quoteValue;
    by.set(q.custId, seen);
  }
  return [...by.values()].sort((a, b) => b.rank - a.rank);
}
