import { turnSignal } from '../common/turn-cancellation';
import { recordLlmCall } from '../common/llm-call-log';
import { beginWebSearch } from '../common/progress';
import { Injectable, Logger } from '@nestjs/common';
import { briefFor, comparedProducts, LOOKUP_FAILED, LOOKUP_TOO_SLOW, namesAModel, NOTHING_FOUND, TRADE_SEARCH_BRIEF } from '@nudge/shared';
import type { ResearchNeeds } from '@nudge/shared';
import { findingsFrom, searchPrompt, wholeAnswer } from './web-search';
import type { UrlCitation } from './web-search';
import type { ResearchProvider, ResearchRequest, ResearchResult, TradeSearchRequest, TradeSearchResult } from './research.provider';
import { admissible } from './research.provider';
import type { PageRead, PageReader } from '../common/trade-figures.monitor';
import { verifyProductPublishers } from './publisher-evidence';

// on a company sweep every effort level returns the same findings, so thinking harder there buys nothing and costs minutes
export const EFFORT_BY_NEED: Readonly<Record<ResearchNeeds, string>> = {
  technical: 'high',
  availability: 'high',
  // multi-angle sweeps, where high takes about four times as long as low for the same findings
  background: 'low',
  people: 'low',
};

// a manual, a family or a comparison is several searches over one product, and on high each one runs to about a minute
export const PRODUCT_ASK_EFFORT = 'low';

// above the slowest trade search, since giving up under it pays the whole wait and then answers unsearched; a list of named projects ran to 30.1s
export const TRADE_SEARCH_TIMEOUT_MS = 45_000;

export const TRADE_SEARCH_EFFORT = 'low';

// about what each timeout lets through at five seconds a call, so a fast runaway stops there and a slow real lookup, which has run to eleven, is never trimmed
export const RESEARCH_MAX_SEARCHES = 20;
export const TRADE_MAX_SEARCHES = 8;
const MODEL_RETRY_MS = 25_000;
const MODEL_RETRY_SEARCHES = 10;
const MODEL_RETRY_PROMPT =
  'The first lookup did not yield a usable technical source for every model. Search and report only on the missing exact models, adding the named manufacturer to each query. Open its original manufacturer product page or datasheet. If the first results are resellers, search again using the exact model and manufacturer with datasheet or PDF. Cite the original publisher URL for each supported finding. Skip distributor listings, marketplaces and copies hosted by third parties. Omit comments about models verified in the first lookup.';
const UNVERIFIED_MODEL =
  /\b(?:could not (?:be )?verif\w*|unverified|no recommendation|couldn['’]t verify|no source-backed (?:difference|comparison)|documentation (?:was|were) not provided)\b/i;

function missingComparisonModels(req: ResearchRequest, findings: ResearchResult['findings']): string[] {
  if (req.needs !== 'technical' || req.ask !== 'comparison') return [];
  const models = comparedProducts(req.question)?.map((side) =>
    side
      .match(/[a-z0-9]+(?:-[a-z0-9]+)*/gi)
      ?.reverse()
      .find(namesAModel),
  );
  if (!models?.every((model) => model !== undefined)) return [];
  const claims = admissible(findings, req.needs)
    .filter((finding) => !UNVERIFIED_MODEL.test(finding.claim))
    .flatMap((finding) => finding.claim.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? []);
  return models.filter((model) => !claims.includes(model.toLowerCase()));
}

export interface WebSearchConfig {
  apiKey: string;
  model: string;
  effort?: Readonly<Partial<Record<ResearchNeeds, string>>>;
  manufacturerDomains?: readonly string[];
  timeoutMs?: number;
  searchesTrade?: boolean;
  tradeTimeoutMs?: number;
  pageReader?: (url: string) => Promise<PageRead>;
  productPageReader?: PageReader;
}

// sending a reasoning block to a model that has none is rejected outright, so the family decides whether it goes
function supportsReasoning(model: string): boolean {
  return /^(gpt-[5-9]|o[1-9])/i.test(model);
}

interface ResponsePart {
  type?: string;
  text?: string;
  annotations?: UrlCitation[];
}

interface ResponseItem {
  type?: string;
  action?: { type?: string };
  content?: ResponsePart[];
}

interface SearchResponse {
  model?: string;
  output?: ResponseItem[];
  tool_usage?: { web_search?: { num_requests?: number } };
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
    input_tokens_details?: {
      cached_tokens?: number;
      cache_write_tokens?: number;
      cache_write_tokens_details?: { ttl_30m_tokens?: number; ttl_12h_tokens?: number };
    };
  };
}

@Injectable()
export class OpenAiResearchProvider implements ResearchProvider {
  private readonly logger = new Logger('research');

  readonly readPage?: (url: string) => Promise<PageRead>;

  constructor(private readonly cfg: WebSearchConfig) {
    this.readPage = cfg.pageReader;
  }

  async look(req: ResearchRequest): Promise<ResearchResult> {
    const started = Date.now();
    const timeout = this.cfg.timeoutMs ?? 90_000;
    const first = await this.find(req, timeout);
    const remaining = Math.min(MODEL_RETRY_MS, timeout - (Date.now() - started));
    const missing = missingComparisonModels(req, first.findings);
    if (remaining >= 1000 && missing.length > 0 && first.findings.length > 0) {
      this.logger.log(`retrying the exact model comparison for "${req.subject}" to find sources for ${missing.join(', ')}`);
      const retry = await this.find(req, remaining, missing);
      const findings = [...first.findings, ...admissible(retry.findings, req.needs)].filter(
        (finding) => !UNVERIFIED_MODEL.test(finding.claim),
      );
      if (missingComparisonModels(req, findings).length < missing.length) return { findings, message: null };
    }
    return first;
  }

  private async find(req: ResearchRequest, timeoutMs: number, missing: readonly string[] = []): Promise<ResearchResult> {
    const started = Date.now();
    const endSearch = beginWebSearch();
    let reported = false;
    try {
      const effort = req.ask ? PRODUCT_ASK_EFFORT : (this.cfg.effort ?? EFFORT_BY_NEED)[req.needs];
      const prompt = searchPrompt(
        req.subject,
        req.needs,
        req.site ?? null,
        req.maker ?? null,
        req.question ?? null,
        req.ask ?? null,
        req.focused,
      );
      const body = {
        model: this.cfg.model,
        tools: [{ type: 'web_search' }],
        max_tool_calls: missing.length > 0 ? MODEL_RETRY_SEARCHES : RESEARCH_MAX_SEARCHES,
        // the responses api keeps every response for 30 days unless told not to, and nothing here reads one back
        store: false,
        input: missing.length > 0 ? `${prompt}\n${MODEL_RETRY_PROMPT}\nMissing models: ${missing.join(', ')}.` : prompt,
        ...(effort && supportsReasoning(this.cfg.model) ? { reasoning: { effort } } : {}),
      };
      const res = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { authorization: `Bearer ${this.cfg.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: turnSignal(timeoutMs),
      });
      if (!res.ok) {
        reported = true;
        this.recordUsage(started, '', undefined, `HTTP ${res.status}`);
        this.logger.warn(`web search failed for "${req.subject}": ${res.status} ${(await res.text()).slice(0, 200)}`);
        return { findings: [], message: LOOKUP_FAILED };
      }
      const json = (await res.json()) as SearchResponse;
      reported = true;
      this.recordUsage(started, body.input, json);
      const sellerDomain = req.ask === 'lifecycle' ? null : (req.sellerDomain ?? null);
      const parsed = this.read(json.output ?? [], sellerDomain, req.maker ?? null);
      const findings = this.cfg.productPageReader ? await verifyProductPublishers(parsed, req, this.cfg.productPageReader) : parsed;
      this.logger.log(
        `web search for "${req.subject}" (${req.needs}) took ${Date.now() - started}ms and returned ${findings.length} findings`,
      );
      return { findings, message: findings.length === 0 ? NOTHING_FOUND : null };
    } catch (e) {
      const err = e as Error;
      if (!reported) this.recordUsage(started, '', undefined, err.name);
      this.logger.warn(`web search threw for "${req.subject}": ${err.message}`);
      const gaveUp = err.name === 'TimeoutError' || err.name === 'AbortError';
      return { findings: [], message: gaveUp ? LOOKUP_TOO_SLOW : LOOKUP_FAILED };
    } finally {
      endSearch();
    }
  }

  // it deliberately shares nothing after the fetch: findingsFrom cuts the prose at every citation and throws away whatever no url backs
  async explain(req: TradeSearchRequest): Promise<TradeSearchResult | null> {
    if (this.cfg.searchesTrade === false) return null;
    const started = Date.now();
    const endSearch = beginWebSearch();
    let reported = false;
    const timeout = this.cfg.tradeTimeoutMs ?? TRADE_SEARCH_TIMEOUT_MS;
    try {
      const body = {
        model: this.cfg.model,
        tools: [{ type: 'web_search' }],
        // the search is forced, which skips the turn spent deciding whether to search and cuts about a third off the wait
        tool_choice: { type: 'web_search' },
        max_tool_calls: TRADE_MAX_SEARCHES,
        store: false,
        instructions: briefFor(TRADE_SEARCH_BRIEF, req.customerQuestions === true),
        input: req.question,
        ...(supportsReasoning(this.cfg.model) ? { reasoning: { effort: TRADE_SEARCH_EFFORT } } : {}),
      };
      const res = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { authorization: `Bearer ${this.cfg.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: turnSignal(timeout),
      });
      if (!res.ok) {
        reported = true;
        this.recordUsage(started, '', undefined, `HTTP ${res.status}`);
        this.logger.warn(`trade search failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
        return null;
      }
      const json = (await res.json()) as SearchResponse;
      reported = true;
      this.recordUsage(started, body.input, json);
      const found = wholeAnswer((json.output ?? []).flatMap((i) => i.content ?? []));
      this.logger.log(`trade search took ${Date.now() - started}ms and read ${found.sources.length} pages`);
      return found.text.trim().length === 0 ? null : found;
    } catch (e) {
      const err = e as Error;
      if (!reported) this.recordUsage(started, '', undefined, err.name);
      const gaveUp = err.name === 'TimeoutError' || err.name === 'AbortError';
      this.logger.warn(`trade search ${gaveUp ? `gave up after ${timeout}ms` : `threw: ${err.message}`}, answering unsearched`);
      return null;
    } finally {
      endSearch();
    }
  }

  private recordUsage(startedAt: number, user: string, response?: SearchResponse, error?: string): void {
    const usage = response?.usage?.input_tokens_details;
    const writes = usage?.cache_write_tokens;
    const split = usage?.cache_write_tokens_details;
    recordLlmCall({
      stage: 'tool',
      provider: 'openai',
      model: response?.model ?? this.cfg.model,
      temperature: 0,
      system: '',
      user,
      completion: (response?.output ?? [])
        .flatMap((item) => item.content ?? [])
        .map((part) => part.text ?? '')
        .join('\n'),
      promptTokens: response?.usage?.input_tokens ?? null,
      completionTokens: response?.usage?.output_tokens ?? null,
      totalTokens: response?.usage?.total_tokens ?? null,
      cachedPromptTokens: response?.usage?.input_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens: writes,
      // Research sends no cache breakpoints or lifetime override, so an omitted split uses OpenAI's 30-minute default.
      cacheWrite30mTokens: split?.ttl_30m_tokens ?? (!split ? writes : undefined),
      cacheWrite12hTokens: split?.ttl_12h_tokens ?? (!split && writes !== undefined ? 0 : undefined),
      webSearchCalls: response?.tool_usage?.web_search?.num_requests ?? null,
      webSearchActions: (response?.output ?? [])
        .filter((item) => item.type === 'web_search_call')
        .map((item) => item.action?.type ?? 'unknown'),
      durationMs: Date.now() - startedAt,
      startedAt,
      ...(error ? { error } : {}),
    });
  }

  private read(output: readonly ResponseItem[], sellerDomain: string | null, maker: string | null): ReturnType<typeof findingsFrom> {
    const fetchedAt = new Date().toISOString();
    const out: ReturnType<typeof findingsFrom> = [];
    for (const item of output) {
      for (const part of item.content ?? []) {
        if (part.type !== 'output_text' || !part.text) continue;
        out.push(...findingsFrom(part.text, part.annotations ?? [], fetchedAt, this.cfg.manufacturerDomains ?? [], sellerDomain, maker));
      }
    }
    return out;
  }
}
