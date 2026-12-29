import type { Whisper } from '@nudge/shared';
import type { ReorderPointRow } from './data-provider';
import { metricDisplay } from './metric-format';

export const REORDER_POINT_CHANNEL = 210;
// their channel's own trigger, items not ordered for this many days
export const REORDER_QUIET_DAYS = 60;
// their table sums the ledger over the 731 days to its end date
export const REORDER_WINDOW_DAYS = 731;

const DAY_MS = 86_400_000;

export function longDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function daysQuiet(row: Pick<ReorderPointRow, 'lastBought' | 'anchor'>): number {
  return Math.round((Date.parse(`${row.anchor}T00:00:00Z`) - Date.parse(`${row.lastBought}T00:00:00Z`)) / DAY_MS);
}

// the ledger can have moved since their channel ran, so an item bought again inside the trigger is no longer one
export function stillQuiet(rows: readonly ReorderPointRow[]): ReorderPointRow[] {
  return rows.filter((r) => r.orders > 0 && daysQuiet(r) >= REORDER_QUIET_DAYS).sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0));
}

// their sentence can count invoice lines as orders and name the wrong span, so every figure here is counted off the ledger
export function reorderPointText(row: ReorderPointRow): string {
  const times = row.orders === 1 ? 'once' : `${row.orders} times`;
  const sales = row.sales === null ? '' : `, ${metricDisplay('money', row.sales)} in all,`;
  return (
    `They ordered item ${row.code} ${times} in the two years to ${longDay(row.anchor)}${sales} ` +
    `and have not ordered it since ${longDay(row.lastBought)}, ${daysQuiet(row)} days before their data ends.`
  );
}

export function fromLedger(
  whispers: readonly { whisper: Whisper; itemRef: string | null }[],
  flagged: readonly ReorderPointRow[],
): Whisper[] {
  const byId = new Map(flagged.map((r) => [r.productId, r]));
  return whispers.flatMap(({ whisper, itemRef }) => {
    if (whisper.channelId !== REORDER_POINT_CHANNEL) return [whisper];
    const hit = itemRef === null ? undefined : byId.get(Number(itemRef));
    // an item with no code of theirs is named by its id, which has no group worth saying
    const item = { code: hit?.code ?? '', group: hit && !hit.code.startsWith('#') ? hit.group : null };
    return hit ? [{ ...whisper, text: reorderPointText(hit), shortText: null, item }] : [];
  });
}
