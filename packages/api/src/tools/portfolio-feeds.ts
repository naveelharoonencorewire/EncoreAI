import { CALL_FIRST_N, isPlanGoal, PLAN_DEFAULT_GOAL, PLAN_GOALS, yearCovers } from '@nudge/shared';
import type { CustomerRef, PermissionScope, PortfolioResult, QuoteOrder, WhisperCategory } from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import { CALL_POOL, rankCallFirst } from '../data/call-first';
import type { GroupOpportunityRow, QuoteRow } from '../data/data-provider';
import { toPortfolioEntry } from '../data/portfolio-facts';
import { groupsForWord } from '../data/portfolio-group';
import { quoteRow, quotesByAccount, rankQuotes } from '../data/quotes';
import { opportunityRow, rankOpportunities } from '../data/wallet-share';
import { planRow } from '../data/week-plan-rows';
import { BUNDLE_TTL_MS, CACHE_LABEL, PORTFOLIO_MAX } from './tool-limits';
import type { PortfolioRequest } from './tool-requests';
import { pageSize, runsTo, ToolArea } from './tool-context';

// ten pages of a plan read at once, so saying more a few times reads no further
const PLAN_READ = 50;

export class PortfolioFeeds extends ToolArea {
  async callFirst(req: PortfolioRequest, asOf: string, allowed: boolean): Promise<PortfolioResult> {
    const ids = req.scope.custIds;
    const [falling, stopped, opportunity, on, quotes] = allowed
      ? await Promise.all([
          this.data.getPortfolio(ids, 'declines', CALL_POOL, undefined, 0),
          this.data.getGroupStops(ids, CALL_POOL, 0),
          this.data.getPortfolio(ids, 'opportunity', CALL_POOL, undefined, 0),
          this.ctx.layerOn(),
          this.quotesFor(req.scope),
        ])
      : [[], [], [], null, []];
    const rows = rankCallFirst(falling, stopped, opportunity, CALL_FIRST_N, quotesByAccount(quotes));
    const layerOn = on;
    const ledgerOn = await this.data.getCoverageDate();
    const thisYear = yearCovers(on, 0);
    const lastYear = yearCovers(on, 1);
    return {
      view: 'call_first',
      matched: null,
      quotesHeld: quotes.length > 0,
      covers:
        thisYear && lastYear
          ? `the last 12 months are ${thisYear} and the year before ${lastYear}, and ${runsTo(layerOn, ledgerOn)}`
          : null,
      assigned: req.scope.assignedCount ?? null,
      entries: rows.map((r) => toPortfolioEntry(r, 'call_first')),
      startAt: 1,
      nextStartAt: null,
      accountsConsidered: ids.length,
      accountsWithoutData: 0,
      asOf,
      partial: false,
    };
  }

  async openQuotes(req: PortfolioRequest, asOf: string, startAt: number): Promise<PortfolioResult> {
    const ranked = rankQuotes(await this.quotesFor(req.scope));
    const rows = ranked.slice(startAt - 1, startAt - 1 + pageSize(req));
    const nextStartAt = startAt - 1 + rows.length < ranked.length ? startAt + rows.length : null;
    return {
      view: 'open_quotes',
      matched: ranked.length,
      quotesHeld: ranked.length > 0,
      assigned: req.scope.assignedCount ?? null,
      entries: rows.map((q) => toPortfolioEntry(quoteRow(q), 'open_quotes')),
      startAt,
      nextStartAt,
      accountsConsidered: req.scope.custIds.length,
      accountsWithoutData: 0,
      asOf,
      partial: nextStartAt !== null || startAt > 1,
    };
  }

  async runAccountQuotes(customer: CustomerRef, scope: PermissionScope, order: QuoteOrder): Promise<PortfolioResult> {
    const asOf = await this.data.getAsOf();
    const mine = (await this.quotesFor(scope)).filter((q) => q.custId === customer.custId);
    const ranked =
      order === 'largest'
        ? rankQuotes(mine)
        : [...mine].sort((a, b) => String(a.quotedOn ?? '9').localeCompare(String(b.quotedOn ?? '9')) || (b.value ?? 0) - (a.value ?? 0));
    const rows = ranked.slice(0, PORTFOLIO_MAX);
    return {
      view: 'open_quotes',
      matched: ranked.length,
      quotesHeld: ranked.length > 0,
      assigned: scope.assignedCount ?? null,
      entries: rows.map((q) => toPortfolioEntry(quoteRow(q), 'open_quotes')),
      startAt: 1,
      nextStartAt: null,
      accountsConsidered: 1,
      accountsWithoutData: 0,
      asOf,
      partial: ranked.length > rows.length,
    };
  }

  private groupOpportunities(scope: PermissionScope, categories: string[]): Promise<GroupOpportunityRow[]> {
    const groups = [...categories].sort().join('|');
    const key = dataCacheKey({ scope, tool: 'GroupOpportunities', customerId: 0, period: groups, dataVersion: CACHE_LABEL });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.data.getGroupOpportunities(scope.custIds, categories));
  }

  async opportunityGroupNames(scope: PermissionScope): Promise<string[]> {
    if (!scope.allowedCategories.includes('Revenue')) return [];
    const key = dataCacheKey({ scope, tool: 'OpportunityGroups', customerId: 0, period: 'book', dataVersion: CACHE_LABEL });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.data.listOpportunityGroups());
  }

  async groupOpportunity(req: PortfolioRequest, asOf: string, startAt: number, allowed: boolean): Promise<PortfolioResult> {
    const said = (req.groupQuery ?? '').trim();
    const categories = allowed && said ? groupsForWord(await this.opportunityGroupNames(req.scope), said) : [];
    const all = categories.length > 0 ? await this.groupOpportunities(req.scope, categories) : [];
    const ranked = rankOpportunities(all, categories);
    const rows = ranked.slice(startAt - 1, startAt - 1 + pageSize(req));
    const nextStartAt = startAt - 1 + rows.length < ranked.length ? startAt + rows.length : null;
    return {
      view: 'group_opportunity',
      groupSaid: categories.length === 1 ? categories[0] : said || null,
      matched: categories.length > 0 ? ranked.length : null,
      assigned: req.scope.assignedCount ?? null,
      entries: rows.map((r) => toPortfolioEntry(opportunityRow(r, categories.length > 1), 'group_opportunity')),
      startAt,
      nextStartAt,
      accountsConsidered: req.scope.custIds.length,
      accountsWithoutData: 0,
      asOf,
      partial: nextStartAt !== null || startAt > 1,
    };
  }

  // the goal rides in on the group query, one kind of whisper or everything from their own ranking
  async weekPlan(req: PortfolioRequest, asOf: string, startAt: number): Promise<PortfolioResult> {
    const goal = isPlanGoal(req.groupQuery) ? req.groupQuery : PLAN_DEFAULT_GOAL;
    const kinds: WhisperCategory[] = [];
    for (const k of goal === 'everything' ? PLAN_GOALS.map((g) => g.goal) : [goal])
      if (k !== 'everything' && req.scope.allowedCategories.includes(k)) kinds.push(k);
    const limit = Math.max(PLAN_READ, startAt - 1 + pageSize(req));
    const key = dataCacheKey({ scope: req.scope, tool: 'WeekPlan', customerId: 0, period: `${goal}|${limit}`, dataVersion: CACHE_LABEL });
    const read =
      kinds.length > 0
        ? await this.cache.getOrSet(key, BUNDLE_TTL_MS, () =>
            this.data.getPlanWhispers(req.scope.custIds, kinds, goal === 'everything', limit),
          )
        : { rows: [], total: 0 };
    const rows = read.rows.slice(startAt - 1, startAt - 1 + pageSize(req));
    // a read that came back full stops at its limit and not at the last whisper, so the next page reads further; the total also counts rows never served
    const more = startAt - 1 + rows.length < read.rows.length || (read.rows.length >= limit && read.total > read.rows.length);
    const nextStartAt = rows.length > 0 && more ? startAt + rows.length : null;
    return {
      view: 'week_plan',
      planGoal: goal,
      matched: kinds.length > 0 ? read.total : null,
      assigned: req.scope.assignedCount ?? null,
      entries: rows.map((r) => toPortfolioEntry(planRow(r), 'week_plan')),
      startAt,
      nextStartAt,
      accountsConsidered: req.scope.custIds.length,
      accountsWithoutData: 0,
      asOf,
      partial: nextStartAt !== null || startAt > 1,
    };
  }

  private quotesFor(scope: PermissionScope): Promise<QuoteRow[]> {
    if (!scope.allowedCategories.includes('Quotes')) return Promise.resolve([]);
    const key = dataCacheKey({ scope, tool: 'OpenQuotes', customerId: 0, period: 'book', dataVersion: CACHE_LABEL });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.data.getOpenQuotes(scope.custIds));
  }
}
