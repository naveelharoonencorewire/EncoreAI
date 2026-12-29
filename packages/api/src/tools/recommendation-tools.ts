import { GROUP_SALES_PERIOD, MIN_POOL_MAKERS } from '@nudge/shared';
import type {
  CustomerRef,
  LineStanding,
  ManufacturerPool,
  PeerItem,
  PermissionScope,
  RecommendationBundle,
  RecommendedGroup,
} from '@nudge/shared';
import type { GroupPerformanceRow } from '../data/data-provider';
import { metricDisplay } from '../data/metric-format';
import { matchPortfolioGroup } from '../data/portfolio-group';
import { poolFromCodes } from './manufacturer-pool';
import { BRIEFING_TOP_N } from './tool-limits';
import { permitted, ToolArea } from './tool-context';

// more than the three it may name so it can pass over ones they already buy
const PEER_ITEMS_N = 5;

const LARGEST_GAP = /largest opportunity is with (.+?) where they are buying approximately/i;

// the briefing names one group the largest opportunity, so a recommendation listing another first reads as contradicting it
export function biggestGapFirst(gaps: readonly string[], texts: readonly string[]): string[] {
  const named = texts.map((t) => LARGEST_GAP.exec(t)?.[1]?.trim().toLowerCase()).find(Boolean);
  const at = named ? gaps.findIndex((g) => g.toLowerCase() === named) : -1;
  return at <= 0 ? [...gaps] : [gaps[at], ...gaps.slice(0, at), ...gaps.slice(at + 1)];
}

// a line bought this year or last is bought, last year with none this year is stopped, and no row with sales in either year is none on record
export function lineStandingOf(
  line: string | null,
  bought: boolean,
  performance: readonly GroupPerformanceRow[],
): { standing: LineStanding | null; stoppedFrom: number | null } {
  if (!line) return { standing: null, stoppedFrom: null };
  if (bought) return { standing: 'bought', stoppedFrom: null };
  const row = performance.find((g) => g.name.toLowerCase() === line.toLowerCase());
  const now = row?.currentYear ?? 0;
  const before = row?.previousYear ?? 0;
  if (now > 0) return { standing: null, stoppedFrom: null };
  return before > 0 ? { standing: 'stopped', stoppedFrom: before } : { standing: 'none', stoppedFrom: null };
}

export class RecommendationTools extends ToolArea {
  async runRecommendation(req: {
    customer: CustomerRef;
    scope: PermissionScope;
    groupQuery: string | null;
    application?: string | null;
    productAsked?: string | null;
  }): Promise<RecommendationBundle> {
    const asOf = await this.data.getAsOf();
    const custId = req.customer.custId;
    // the same gate as the fact tools, or a rep without the Revenue feed is handed the year's sales by way of a recommendation
    const hasRevenue = req.scope.allowedCategories.includes('Revenue');
    const [groups, performance, items, ranked] = await Promise.all([
      hasRevenue ? this.data.getProductGroups(custId) : [],
      hasRevenue ? this.data.getGroupPerformance(custId) : [],
      hasRevenue ? this.data.getAccountItemCodes(custId) : [],
      this.data.getRankedWhispers(custId, BRIEFING_TOP_N * 2),
    ]);
    const [pool, peerItems] =
      hasRevenue && req.groupQuery
        ? await Promise.all([
            this.runManufacturerPool({ scope: req.scope, groupQuery: req.groupQuery }),
            this.peerItemsFor(custId, req.groupQuery),
          ])
        : [null, [] as PeerItem[]];
    const money = (n: number | null): string | null => (n === null ? null : metricDisplay('money', n));
    // served as they are, so the model says a direction and never computes the rate itself
    const leading = performance
      .filter((g) => (g.currentYear ?? g.sales ?? 0) > 0)
      .sort((a, b) => (b.currentYear ?? b.sales ?? 0) - (a.currentYear ?? a.sales ?? 0))
      .slice(0, 5);
    const strengths: RecommendedGroup[] = leading.map((g) => ({
      name: g.name,
      thisYear: money(g.currentYear ?? g.sales),
      lastYear: money(g.previousYear),
    }));
    const gaps = biggestGapFirst(
      groups
        .filter((g) => !g.buying)
        .sort((a, b) => (b.target?.value ?? 0) - (a.target?.value ?? 0))
        .map((g) => g.name),
      ranked.map((w) => w.text),
    ).slice(0, 5);
    const line = pool?.group ?? null;
    const named = req.groupQuery?.trim() ?? '';
    const narrowerThanLine =
      line && req.productAsked ? req.productAsked : line && named && !line.toLowerCase().includes(named.toLowerCase()) ? named : null;
    const held = line ? groups.find((g) => g.name === line && g.buying) : undefined;
    const lineBought = held?.sales?.display ?? null;
    const { standing: lineStanding, stoppedFrom } = hasRevenue
      ? lineStandingOf(line, held !== undefined, performance)
      : { standing: null, stoppedFrom: null };
    const lineStoppedFrom = money(stoppedFrom);
    // summed over every code the account buys, since a top slice would serve a maker's part as its whole
    const makersTheyBuy = poolFromCodes(items);
    const allowed = permitted(req.scope, null);
    const whispers = ranked
      .filter((w) => allowed.includes(w.category))
      .slice(0, BRIEFING_TOP_N)
      .map((w) => w.shortText ?? w.text);
    const facts: RecommendationBundle['facts'] = [];
    // both years on one line with the direction said, since two lines a group get their years swapped in the answer
    strengths.forEach((s, i) => {
      const now = leading[i].currentYear ?? leading[i].sales;
      const before = leading[i].previousYear;
      const moved =
        typeof now !== 'number' || typeof before !== 'number' || now === before
          ? ''
          : now > before
            ? ', up on last year'
            : ', down on last year';
      if (s.thisYear && s.lastYear)
        facts.push({ value: null, display: `${s.name}: ${s.thisYear} this year against ${s.lastYear} last year${moved}` });
      else if (s.thisYear) facts.push({ value: null, display: `${s.name}: ${s.thisYear} this year` });
      else if (s.lastYear) facts.push({ value: null, display: `${s.name}: ${s.lastYear} last year` });
    });
    for (const m of makersTheyBuy.slice(0, 5))
      facts.push({ value: null, display: `${m.manufacturer} already supplies ${metricDisplay('money', m.sales)} of what they buy` });
    if (pool)
      for (const m of pool.makers.slice(0, 5))
        facts.push({
          value: null,
          display: `${m.manufacturer} sells ${metricDisplay('money', m.sales)} of ${pool.group ?? req.groupQuery} ${pool.source === 'book' ? 'on your book' : 'across the distributor'}`,
        });
    for (const w of whispers) facts.push({ value: null, display: w });
    for (const i of peerItems)
      facts.push({ value: i.accounts, display: `item ${i.code} is bought by ${i.accounts} other accounts of their type` });
    // the group figure is two years summed, so the fact names that period and never calls it one year
    if (line && lineBought) facts.push({ value: null, display: `${line}: ${lineBought} ${GROUP_SALES_PERIOD}` });
    if (line && lineStoppedFrom) facts.push({ value: null, display: `${line}: ${lineStoppedFrom} last year and none this year` });
    return {
      customer: req.customer,
      asOf,
      line,
      narrowerThanLine,
      lineBought,
      lineStanding,
      lineStoppedFrom,
      application: pool?.group ? (req.application ?? null) : null,
      pool,
      strengths,
      gaps,
      makersTheyBuy,
      whispers,
      peerItems,
      facts,
      partial: false,
    };
  }

  private async peerItemsFor(custId: number, groupQuery: string): Promise<PeerItem[]> {
    try {
      const group = matchPortfolioGroup(await this.data.listEntityGroups(), groupQuery);
      if (!group) return [];
      const rows = await this.data.getPeerGroupItems(custId, group.name, PEER_ITEMS_N);
      return rows.map((r) => ({
        ...r,
        description: r.description && r.description.toUpperCase() !== r.code.toUpperCase() ? r.description : null,
      }));
    } catch {
      return [];
    }
  }

  async runManufacturerPool(req: { scope: PermissionScope; groupQuery: string }): Promise<ManufacturerPool> {
    const asOf = await this.data.getAsOf();
    const custIds = req.scope.custIds;
    // matched against every group at the entity, since a line the book has never bought still has to land on the name their data uses
    const group = matchPortfolioGroup(await this.data.listEntityGroups(), req.groupQuery);
    if (!group) return { group: null, source: 'book', makers: [], asOf };
    const bookHolds = (await this.data.listPortfolioGroups(custIds)).some((g) => g.name === group.name);
    const fromBook = bookHolds ? poolFromCodes(await this.data.getGroupItemCodes(custIds, group.name)) : [];
    if (fromBook.length >= MIN_POOL_MAKERS) return { group: group.name, source: 'book', makers: fromBook, asOf };
    const fromEntity = poolFromCodes(await this.data.getGroupItemCodes(null, group.name));
    return fromEntity.length > fromBook.length
      ? { group: group.name, source: 'distributor', makers: fromEntity, asOf }
      : { group: group.name, source: 'book', makers: fromBook, asOf };
  }
}
