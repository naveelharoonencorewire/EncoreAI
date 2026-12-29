import { Logger } from '@nestjs/common';
import type { AccountIdentity, AccountMetrics, MetricFact, Whisper, WhisperBundle } from '@nudge/shared';
import { itemCodesIn, toSpeakable } from '../answer/speakable';
import { dataCacheKey } from '../cache/cache.service';
import { checkWhisperText } from '../validation/whisper-sanity';
import { WALLET_SHARE_CHANNEL } from '../data/wallet-share';
import { profitFirst } from './profit-first';
import { BRIEFING_MAX, BRIEFING_TOP_N, BUNDLE_TTL_MS, CACHE_LABEL, EVIDENCE_MAX_BYTES, FEED_TOP_N, IDENTITY_GROUPS } from './tool-limits';
import type { MetricRequest, ToolRequest } from './tool-requests';
import { fact, pageStart, permitted, ToolArea } from './tool-context';

// only a later duplicate is dropped, which is why the router over-fetches
function dedupeByProductCategory(whispers: Whisper[], known: readonly string[]): Whisper[] {
  const seen = new Set<string>();
  return whispers.filter((w) => {
    const key = categoryOf(w, known);
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// the two reads build their ids differently, so one whisper is known by its channel and words
function sameWhisper(w: Whisper): string {
  return `${w.channelId}|${w.text.trim().toLowerCase()}`;
}

// the ranked query has no product column, so the category is read out of the whisper text, longest name first
function categoryOf(w: Whisper, known: readonly string[]): string | null {
  const direct = w.productCategory?.trim();
  if (direct) return direct.toLowerCase();
  const text = `${w.text} ${w.shortText ?? ''}`.toLowerCase();
  for (const name of [...known].sort((a, b) => b.length - a.length)) {
    if (text.includes(name.toLowerCase())) return name.toLowerCase();
  }
  return null;
}

export class BriefingTools extends ToolArea {
  private readonly logger = new Logger('whispers');

  async run(req: ToolRequest): Promise<WhisperBundle> {
    // scopeHash in the key means a narrower-scope user can never be served a broader-scope user's cached bundle
    const key = dataCacheKey({
      scope: req.scope,
      tool: req.tool,
      customerId: req.customer.custId,
      // the position is part of the key, or asking for the rest is served the first few back out of the cache
      period: `${req.category ?? 'ranked'}:${pageStart(req)}:${req.ranked === true ? `rank${req.topN ?? ''}` : 'narrative'}:${(req.groupQuery ?? '').toLowerCase()}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.build(req));
  }

  // summed here because the model may not add figures, on the basis the whisper text quotes so the parts reconcile
  async runOpportunityTotal(req: MetricRequest): Promise<AccountMetrics> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetOpportunityTotal',
      customerId: req.customer.custId,
      period: 'opportunity-total',
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildOpportunityTotal(req));
  }

  private async buildOpportunityTotal(req: MetricRequest): Promise<AccountMetrics> {
    const asOf = await this.data.getAsOf();
    // a rep without the Revenue feed must not learn the size of the wallet-share opportunities by way of a total
    const allowed = req.scope.allowedCategories.includes('Revenue');
    const whispers = allowed ? await this.data.getWhispers(req.customer.custId, ['Revenue']) : [];

    const byCategory = new Map<string, { gap: number; realistic: number }>();
    for (const w of whispers) {
      const category = w.productCategory?.trim();
      // a quarterly fall and a concentration row carry a gap on the same line but measure something else, so only the wallet share gap is summed
      if (w.channelId !== WALLET_SHARE_CHANNEL || !category || w.opportunityGap === null || w.opportunityGap <= 0) continue;
      // one entry per line, a category can carry more than one whisper and adding both would double-count the same gap
      if (!byCategory.has(category)) {
        byCategory.set(category, { gap: w.opportunityGap, realistic: w.realisticOpportunity ?? 0 });
      }
    }

    const facts: MetricFact[] = [];
    if (byCategory.size > 0) {
      const totalGap = [...byCategory.values()].reduce((s, v) => s + v.gap, 0);
      const totalRealistic = [...byCategory.values()].reduce((s, v) => s + v.realistic, 0);
      facts.push(
        fact('opportunity_total', 'Total open opportunity', 'money', totalGap),
        fact('opportunity_realistic', 'Realistic share of it', 'money', totalRealistic),
        fact('opportunity_lines', 'Product lines it covers', 'count', byCategory.size),
      );
    }
    return { customer: req.customer, source: 'NudgeWhispers', facts, asOf, partial: false };
  }

  private async build(req: ToolRequest): Promise<WhisperBundle> {
    const asOf = await this.ctx.layerAsOf();
    const allowed = permitted(req.scope, req.category);

    let whispers: Whisper[] = [];
    let identity: AccountIdentity | undefined;
    let total = 0;
    let startAt = 1;
    let nextStartAt: number | null = null;
    let groupMissed: string | null = null;
    let cut = false;
    if (allowed.length > 0) {
      const wantsRanking = req.tool === 'GetCustomerBriefing' && req.ranked === true;
      const briefing =
        req.tool === 'GetCustomerBriefing' && !wantsRanking ? await this.data.getWhispers(req.customer.custId, ['Briefing']) : [];
      const asked = Math.min(Math.max(req.topN ?? BRIEFING_TOP_N, 1), BRIEFING_MAX);
      const raw =
        req.tool === 'GetCustomerBriefing'
          ? // an entity whose engine has not written the narrative rows still gets a briefing, from the ranking
            briefing.length > 0
            ? briefing
            : await this.data.getRankedWhispers(req.customer.custId, asked * 2)
          : await this.data.getWhispers(req.customer.custId, allowed);

      whispers = raw.filter((w) => allowed.includes(w.category));
      if (req.groupQuery && req.tool !== 'GetCustomerBriefing') {
        const wanted = req.groupQuery.trim().toLowerCase();
        const about = whispers.filter((w) => `${w.productCategory ?? ''} ${w.text}`.toLowerCase().includes(wanted));
        if (about.length > 0) whispers = about;
        else if (whispers.length > 0 && wanted !== (req.category ?? '').toLowerCase()) groupMissed = req.groupQuery.trim();
      }
      if (req.tool === 'GetCustomerBriefing') {
        const groups = await this.data.getProductGroups(req.customer.custId);
        const known = groups.map((g) => g.name);
        identity = {
          accountNumber: req.customer.accountNumber ?? null,
          customerType: req.customer.customerType,
          // the group read returns gaps as well, and an account buying fewer than three would be said to buy them; the names are Revenue's, as the group tools hold
          topGroups: req.scope.allowedCategories.includes('Revenue')
            ? groups
                .filter((g) => g.buying)
                .map((g) => g.name)
                .slice(0, IDENTITY_GROUPS)
            : [],
        };
        if (briefing.length > 0) {
          whispers = profitFirst(whispers);
          total = whispers.length;
        } else {
          // their ranking table holds only some of an account's whispers, so a top few it falls short of is filled from their own rows
          const first = dedupeByProductCategory(whispers, known);
          const more = wantsRanking && first.length < asked ? await this.data.getWhispers(req.customer.custId, allowed) : [];
          const held = new Set(whispers.map(sameWhisper));
          const ranked =
            more.length > 0 ? dedupeByProductCategory([...whispers, ...more.filter((w) => !held.has(sameWhisper(w)))], known) : first;
          // counted before the cut, or a briefing can never say the account holds more than the few it shows
          total = ranked.length;
          whispers = ranked.slice(0, asked);
        }
      }
      if (req.tool !== 'GetCustomerBriefing') total = whispers.length;
      if (req.tool !== 'GetCustomerBriefing') {
        startAt = Math.min(pageStart(req), Math.max(total, 1));
        whispers = whispers.slice(startAt - 1, startAt - 1 + FEED_TOP_N);
        nextStartAt = startAt - 1 + whispers.length < total ? startAt + whispers.length : null;
      }
      whispers = await this.makeSpeakable(req.customer.custId, whispers);
      const kept = withinBytes(whispers, EVIDENCE_MAX_BYTES);
      if (kept.length < whispers.length) {
        cut = true;
        // a feed's records past the cap start the next page, so "more" reaches them and none are lost
        if (req.tool !== 'GetCustomerBriefing') nextStartAt = startAt + kept.length;
        whispers = kept;
      }
      this.reportUnsoundWhispers(req.customer.name, whispers);
    }

    return {
      customer: req.customer,
      category: req.category,
      identity,
      whispers,
      asOf,
      partial: cut,
      total,
      startAt,
      nextStartAt,
      ...(groupMissed ? { groupMissed } : {}),
    };
  }

  // logged once per served whisper, since the fix is in their generator and not here
  private reportUnsoundWhispers(customerName: string, whispers: Whisper[]): void {
    for (const w of whispers) {
      for (const issue of checkWhisperText(w.text)) {
        this.logger.warn(`unsound whisper [${issue.rule}] channel ${w.channelId} for ${customerName}: ${issue.detail}`);
      }
    }
  }

  private async makeSpeakable(custId: number, whispers: Whisper[]): Promise<Whisper[]> {
    const codes = [...new Set(whispers.flatMap((w) => itemCodesIn(w.text)))];
    const categories = codes.length > 0 ? await this.data.getItemCategories(custId, codes) : new Map();
    return whispers.map((w) => {
      // the short form is written for speech and states the period its figure covers, which the long form leaves off
      const source = w.shortText ?? w.text;
      const spoken = toSpeakable(source, categories);
      return { ...w, spokenText: spoken === source ? null : spoken };
    });
  }
}

// whole records in order while their JSON fits the cap, always the first, so one long record is still answered and the rest page on
export function withinBytes(whispers: Whisper[], max: number): Whisper[] {
  let kept = 0;
  while (kept < whispers.length && (kept === 0 || Buffer.byteLength(JSON.stringify(whispers.slice(0, kept + 1)), 'utf8') <= max)) kept += 1;
  return whispers.slice(0, kept);
}
