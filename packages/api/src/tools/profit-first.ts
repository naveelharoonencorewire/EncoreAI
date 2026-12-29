import type { Whisper } from '@nudge/shared';

// the engine's own briefing rows: the mix of stock and drop-ship, small orders, and gross profit against the average for the customer type
const DROP_SHIP = 702;
const SMALL_ORDERS = 706;
const GROSS_PROFIT = 707;

// a margin under a third of the type's average marks only a small share of a distributor's accounts
const MARGIN_SHARE_OF_AVERAGE = 1 / 3;

// small orders at 90% or more is ordinary at some distributors, so it joins the lead only beside a margin that is already extreme
const COSTLY_SHARE = 90;

function percentIn(text: string, re: RegExp): number | null {
  const m = re.exec(text);
  return m ? Number(m[1]) : null;
}

export function marginIsExtreme(text: string): boolean {
  const margin = percentIn(text, /gross profit average was (-?[\d.]+)%/i);
  const average = percentIn(text, /average of (-?[\d.]+)%/i);
  return margin !== null && average !== null && average > 0 && margin < average * MARGIN_SHARE_OF_AVERAGE;
}

export function profitLead(whispers: readonly Whisper[]): Whisper | null {
  const first = whispers[0];
  return first && first.channelId === GROSS_PROFIT && marginIsExtreme(first.text) ? first : null;
}

export function leadsWithMargin(written: string, lead: Whisper): boolean {
  const margin = percentIn(lead.text, /gross profit average was (-?[\d.]+)%/i);
  const average = percentIn(lead.text, /average of (-?[\d.]+)%/i);
  const first = written.split('\n').find((l) => /^\s*[-*]\s+/.test(l)) ?? '';
  const has = (n: number | null): boolean => n !== null && new RegExp(`(?<![\\d.])${String(n).replace('.', '\\.')}%`).test(first);
  return has(margin) && has(average);
}

// an extreme margin and the costly rows beside it go first, since the model leads with the first rows and can leave out the rest
export function profitFirst(whispers: readonly Whisper[]): Whisper[] {
  const margin = whispers.find((w) => w.channelId === GROSS_PROFIT);
  if (!margin || !marginIsExtreme(margin.text)) return [...whispers];
  const costly = (w: Whisper): boolean =>
    (w.channelId === DROP_SHIP && (percentIn(w.text, /(\d+)% drop shipments/i) ?? 0) >= COSTLY_SHARE) ||
    (w.channelId === SMALL_ORDERS && (percentIn(w.text, /which is (\d+)% of their total orders/i) ?? 0) >= COSTLY_SHARE);
  const lead = [margin, ...whispers.filter(costly)];
  return [...lead, ...whispers.filter((w) => !lead.includes(w))];
}
