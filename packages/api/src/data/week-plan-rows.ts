import type { PlanWhisperRow, PlanWhispers, PortfolioRow } from './data-provider';
import { REORDER_POINT_CHANNEL } from './reorder-point';
import { isServed, servedText } from './whisper-period';

// the reorder point, same item and key item channels keep a product id or the item code where the group would be
const NO_GROUP_CHANNELS = new Set([REORDER_POINT_CHANNEL, 307, 310]);

// the largest gross profit first, as every whisper list is ordered
export function byPlanOrder(a: PlanWhisperRow, b: PlanWhisperRow): number {
  return (b.grossProfit ?? -1) - (a.grossProfit ?? -1) || (b.revenue ?? -1) - (a.revenue ?? -1) || a.name.localeCompare(b.name);
}

// the reorder point sentence counts two years of invoice lines as a year of orders, so on a plan that whisper is named by its kind alone
export function planSentence(channelId: number, text: string | null): string | null {
  if (!text || channelId === REORDER_POINT_CHANNEL) return null;
  const said = servedText(channelId, text.trim());
  return said || null;
}

export function mergePlan(batches: readonly PlanWhispers[], limit: number): PlanWhispers {
  const rows = batches
    .flatMap((b) => b.rows)
    .filter((r) => isServed(r.channelId))
    .sort(byPlanOrder)
    .slice(0, limit);
  return { rows, total: batches.reduce((n, b) => n + b.total, 0) };
}

export function planRow(r: PlanWhisperRow): PortfolioRow {
  return {
    name: r.name,
    custId: r.custId,
    rank: r.grossProfit ?? 0,
    currentSales: null,
    previousSales: null,
    change: null,
    opportunity: r.grossProfit,
    accounts: null,
    group: NO_GROUP_CHANNELS.has(r.channelId) ? null : r.product,
    whisperKind: r.channel,
    whisperSaid: r.said,
    revenueImpact: r.revenue,
  };
}
