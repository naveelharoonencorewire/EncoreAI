import { brandsNamedOutsidePool, shownCustomerType } from '@nudge/shared';
import { Injectable } from '@nestjs/common';
import { answerNamesCustomer } from '@nudge/shared';
import { scorecardAllowList } from '../answer/scorecard-answer';
import type {
  AccountComparison,
  RecommendationBundle,
  AccountItemList,
  AccountMetrics,
  GeneratedAnswer,
  GroupPerformanceList,
  PeriodSummary,
  PortfolioResult,
  PriceMethodMix,
  PricingRisk,
  ProductGroupList,
  RevenueSummary,
  WhisperBundle,
} from '@nudge/shared';
import type { ItemTotal } from '../tools/tool-requests';

interface AllowedFact {
  value: number | null;
  display: string;
  // this code wrote it and the model never sees it as a figure, so a period inside one is a label with no number to trace
  label?: string;
}

export interface ValidationResult {
  ok: boolean;
  violations: string[];
}

@Injectable()
export class ValidationService {
  validate(answer: GeneratedAnswer, bundle: WhisperBundle): ValidationResult {
    const violations: string[] = [];
    const text = `${answer.spoken}\n${answer.written}`;
    // a product group or a customer type in the identity line can carry digits, as a cord rated 600v does, and a name is not a figure
    const names = [bundle.customer.name, shownCustomerType(bundle.identity?.customerType), ...(bundle.identity?.topGroups ?? [])];
    const figures = names.reduce<string>((t, n) => withoutName(t, n), text);

    const served = new Served();
    const add = (s: string): void => served.add(s);

    for (const w of bundle.whispers) {
      add(w.text);
      // the short form is what gets spoken, and it states the same opportunity per year where the long form states it over two
      if (w.shortText) add(w.shortText);
      if (w.spokenText) add(w.spokenText);
      add(w.channelDescription);
      for (const v of [w.realisticOpportunity, w.revenueImpact, w.grossProfitImpact]) {
        if (v === null) continue;
        add(`$${v}`);
        add(`$${v.toLocaleString('en-US')}`);
      }
      if (w.rank !== null) add(String(w.rank));
    }
    add(bundle.asOf);
    // their account numbers carry digits, so an unserved one would read as an invented figure and a served one has to be allowed
    if (bundle.identity?.accountNumber) add(bundle.identity.accountNumber);
    if (bundle.total !== undefined) {
      add(String(bundle.total));
      add(String(bundle.whispers.length));
    }

    violations.push(...served.check(figures));

    if (bundle.whispers.length > 0 && !answerNamesCustomer(text, bundle.customer.name)) {
      violations.push('missing or incorrect customer name');
    }

    return { ok: violations.length === 0, violations };
  }

  // a shorter version of the last answer may carry only the figures that answer said, which were checked when it was given
  validateAgainstSaid(shorter: string, said: string, name: string | null): ValidationResult {
    const served = new Served();
    served.add(said);
    const violations = served.check(withoutName(shorter, name));
    return { ok: violations.length === 0, violations };
  }

  validateRevenue(answer: GeneratedAnswer, summary: RevenueSummary): ValidationResult {
    return this.validateFacts(answer, summary.facts, summary.asOf, summary.customer.name, summary.covers);
  }

  validateMetrics(answer: GeneratedAnswer, group: AccountMetrics): ValidationResult {
    return this.validateFacts(answer, group.facts, group.asOf, group.customer.name, group.covers, group.said ?? null);
  }

  validateProductGroups(answer: GeneratedAnswer, list: ProductGroupList): ValidationResult {
    const facts: AllowedFact[] = [
      { value: list.buyingCount, display: String(list.buyingCount) },
      { value: list.potentialCount, display: String(list.potentialCount) },
    ];
    for (const g of list.groups) {
      facts.push({ value: null, display: g.name });
      if (g.target) facts.push(g.target);
      if (g.sales) facts.push(g.sales);
      if (g.model) facts.push(g.model);
      if (g.peers)
        facts.push(
          { value: g.peers.buyers, display: g.peers.buyers.toLocaleString('en-US') },
          { value: g.peers.of, display: g.peers.of.toLocaleString('en-US') },
        );
    }
    return this.validateFacts(answer, facts, list.asOf, list.customer.name);
  }

  // the group names carry digits of their own, "3-Phase Power" among them
  validateGroupPerformance(answer: GeneratedAnswer, list: GroupPerformanceList): ValidationResult {
    const flat: AllowedFact[] = [...list.totals];
    for (const g of list.groups) {
      flat.push({ value: null, display: g.name });
      for (const f of g.facts) flat.push(f);
    }
    if (list.floorShare) flat.push({ value: null, display: list.floorShare });
    if (list.largestMove) flat.push({ value: null, display: list.largestMove.share });
    return this.validateFacts(answer, flat, list.asOf, list.customer.name, list.covers);
  }

  validatePortfolio(answer: GeneratedAnswer, result: PortfolioResult): ValidationResult {
    const flat: AllowedFact[] = [];
    if (result.group) {
      flat.push({ value: null, display: result.group.name });
      flat.push({ value: result.group.accounts, display: String(result.group.accounts) });
    }
    if (result.without) flat.push({ value: null, display: result.without.name });
    const read = result.groupsRead ?? [];
    if (read.length > 1) flat.push({ value: read.length, display: String(read.length) });
    for (const name of [...read, ...(result.groupsLeftOut ?? [])]) flat.push({ value: null, display: name });
    for (const n of [result.assigned, result.accountsConsidered, result.matched]) {
      if (typeof n === 'number') flat.push({ value: n, display: String(n) });
    }
    for (const n of result.entries.map((_, i) => result.startAt + i)) {
      flat.push({ value: n, display: String(n) });
    }
    for (const e of result.entries) {
      flat.push({ value: null, display: e.name });
      if (e.accountNumber) flat.push({ value: null, display: e.accountNumber });
      for (const f of e.facts) flat.push(f);
    }
    for (const f of result.bookFacts ?? []) flat.push(f);
    const said = [result.covers, result.span, result.amounts, result.window].filter(Boolean).join(' ');
    return this.validateFacts(answer, flat, result.asOf, null, said || null);
  }

  validateScorecard(answer: GeneratedAnswer, c: AccountComparison, extra: readonly string[] = []): ValidationResult {
    const flat: AllowedFact[] = [...scorecardAllowList(c), ...extra.map((display) => ({ value: null, display }))];
    return this.validateFacts(answer, flat, c.asOf, null, c.covers);
  }

  validatePeriod(answer: GeneratedAnswer, summary: PeriodSummary): ValidationResult {
    return this.validateFacts(answer, withGroups(summary.facts, summary.groups), summary.asOf, summary.customer.name, summary.covers);
  }

  validatePricingRisk(answer: GeneratedAnswer, risk: PricingRisk): ValidationResult {
    const flat = withGroups(risk.facts, [...risk.gaps, ...risk.peerItems]);
    return this.validateFacts(answer, flat, risk.asOf, risk.customer.name);
  }

  validatePriceMethod(answer: GeneratedAnswer, mix: PriceMethodMix): ValidationResult {
    return this.validateFacts(answer, withGroups(mix.facts, mix.candidates), mix.asOf, mix.customer.name, mix.covers);
  }

  validateItemList(answer: GeneratedAnswer, list: AccountItemList): ValidationResult {
    const flat: AllowedFact[] = [];
    flat.push({ value: null, display: list.title });
    if (list.also) flat.push({ value: null, display: list.also.title });
    for (const it of [...list.items, ...(list.also?.items ?? [])]) {
      flat.push({ value: null, display: it.label });
      for (const f of it.facts) flat.push(f);
    }
    return this.validateFacts(answer, flat, list.asOf, list.customer.name);
  }

  validateItemTotal(answer: GeneratedAnswer, total: ItemTotal): ValidationResult {
    const flat: AllowedFact[] = [{ value: null, display: total.covers }, ...total.facts];
    for (const it of total.items) flat.push({ value: null, display: it.label }, ...it.facts);
    return this.validateFacts(answer, flat, total.asOf, total.customer.name);
  }

  validateRecommendation(answer: GeneratedAnswer, bundle: RecommendationBundle): ValidationResult {
    const facts: AllowedFact[] = [
      ...bundle.facts,
      ...bundle.strengths.map((s) => ({ value: null, display: s.name })),
      ...bundle.gaps.map((g) => ({ value: null, display: g })),
    ];
    // the product the rep asked about is a name, so the 67 of "SCP-X IP67" is no invented figure
    const asked = bundle.narrowerThanLine ?? null;
    const named = asked ? [asked, ...asked.split(/\s+/).filter((w) => /[a-z]/i.test(w) && /\d/.test(w))] : [];
    const unnamed = (s: string): string => named.reduce((acc, n) => withoutName(acc, n), s);
    const base = this.validateFacts(
      { ...answer, spoken: unnamed(answer.spoken), written: unnamed(answer.written) },
      facts,
      bundle.asOf,
      bundle.customer.name,
    );
    const served = [...(bundle.pool?.makers ?? []), ...bundle.makersTheyBuy].map((m) => m.manufacturer);
    const outside = brandsNamedOutsidePool(`${answer.spoken}\n${answer.written}`, served);
    const violations = [...base.violations, ...outside.map((b) => `maker not in the served pool: ${b}`)];
    return { ok: violations.length === 0, violations };
  }

  // the display is added whole, so a formatted figure allow-lists the exact tokens the answer emits
  validateFacts(
    answer: GeneratedAnswer,
    facts: readonly AllowedFact[],
    asOf: string,
    customerName: string | null,
    covers: string | null = null,
    // the period the rep themselves named, which is a label and not a figure: without it "the last 2 months" would be rejected for saying 2
    said: string | null = null,
  ): ValidationResult {
    const violations: string[] = [];
    const text = `${answer.spoken}\n${answer.written}`;

    const served = new Served();
    const add = (s: string): void => served.add(s);

    for (const f of facts) {
      add(f.display);
      // "Sales in the last 12 months" states a period and no figure, and without this the label's own number reads as invented
      if (f.label) add(f.label);
      if (f.value !== null) {
        // a value whose display is an amount is an amount however the answer writes it
        const sign = f.display.includes('$') ? '$' : '';
        add(`${sign}${f.value}`);
        add(`${sign}${f.value.toLocaleString('en-US')}`);
      }
    }
    add(asOf);
    if (covers) add(covers);
    if (said) add(said);

    violations.push(...served.check(withoutName(text, customerName)));

    if (customerName !== null && facts.length > 0 && !answerNamesCustomer(text, customerName)) {
      violations.push('missing or incorrect customer name');
    }

    return { ok: violations.length === 0, violations };
  }
}

function withGroups(facts: AllowedFact[], groups: { name: string; facts: AllowedFact[] }[]): AllowedFact[] {
  const flat: AllowedFact[] = [...facts];
  for (const g of groups) {
    flat.push({ value: null, display: g.name });
    for (const f of g.facts) flat.push(f);
  }
  return flat;
}

// a thousands-grouped amount is one figure, or "$12,345" and "Orders: 67" would allow-list the fragments an invented "$67,345" is made of
const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const MINUS = String.raw`[-\u2212]`;

export function extractNumbers(s: string): string[] {
  return (s.match(new RegExp(NUMBER, 'g')) ?? []).map(bare);
}

function bare(n: string): string {
  return n.replace(/,/g, '');
}

// a minus set straight onto the figure or its dollar sign, or an amount in brackets, and never the hyphen of a range, a code or a bullet
const SIGNED = new RegExp(String.raw`(?<=^|[\s(:])${MINUS}\$?(${NUMBER})|\$\s?${MINUS}(${NUMBER})|\(\$(${NUMBER})\)`, 'g');

function extractNegatives(s: string): string[] {
  return [...s.matchAll(SIGNED)].map((m) => bare(m[1] ?? m[2] ?? m[3]));
}

const SCALE: Record<string, string> = { k: 'k', thousand: 'k', m: 'm', mm: 'm', million: 'm', b: 'b', bn: 'b', billion: 'b' };
const SCALED = new RegExp(String.raw`\$\s?${MINUS}?(${NUMBER})\s?(k|thousand|mm|million|m|bn|billion|b)\b`, 'gi');

function extractScaled(s: string): { token: string; written: string }[] {
  return [...s.matchAll(SCALED)].map((m) => ({ token: `${bare(m[1])}${SCALE[m[2].toLowerCase()]}`, written: m[0] }));
}

// what the tools served, read the way the answer is read: every figure, those written as money, those written negative and those given a scale
class Served {
  private readonly numbers = new Set<string>();
  private readonly money = new Set<string>();
  private readonly negative = new Set<string>();
  private readonly scaled = new Set<string>();

  add(s: string): void {
    for (const num of extractNumbers(s)) this.numbers.add(num);
    for (const num of extractMoney(s)) this.money.add(num);
    for (const num of extractNegatives(s)) this.negative.add(num);
    for (const { token } of extractScaled(s)) this.scaled.add(token);
  }

  check(figures: string): string[] {
    const violations: string[] = [];
    for (const num of extractNumbers(figures)) {
      if (!this.numbers.has(num)) violations.push(`unsupported number: ${num}`);
    }
    violations.push(...countsAsMoney(figures, this.numbers, this.money));
    // a served loss written without its minus still passes, since the code drops the sign itself once a verb says up or down
    for (const num of new Set(extractNegatives(figures))) {
      if (this.numbers.has(num) && !this.negative.has(num)) violations.push(`a minus no tool served: -${num}`);
    }
    for (const { token, written } of extractScaled(figures)) {
      if (this.numbers.has(token.slice(0, -1)) && !this.scaled.has(token)) violations.push(`a scale no tool served: ${written}`);
    }
    return violations;
  }
}

// the account's name is taken out before figures are read, so the 1 of 1TRAQ is no invented number while a 1 anywhere else still is
function withoutName(text: string, name: string | null): string {
  const n = name?.trim();
  if (!n || !/\d/.test(n)) return text;
  // a name held with a double space is still the name when an answer says it with one
  const escaped = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  // a name that reads as an amount, 3M or 2K, is matched only as written, so "$3m" or "3m in sales" stays a figure to check
  const magnitude = /^\d+(?:\.\d+)?\s?(?:k|m|mm|b|bn)$/i.test(n);
  return text.split(new RegExp(`(?<![A-Za-z0-9$.,])${escaped}(?![A-Za-z0-9%])`, magnitude ? 'g' : 'gi')).join(' ');
}

// $-67 is money as much as -$67 is
function extractMoney(s: string): string[] {
  return [...s.matchAll(new RegExp(String.raw`\$\s?${MINUS}?(${NUMBER})`, 'g'))].map((m) => bare(m[1]));
}

// a figure served only as a count and written with a dollar sign, as "$7655 orders" from a whisper's "7655 orders", reads as money no tool served
function countsAsMoney(text: string, allowed: ReadonlySet<string>, money: ReadonlySet<string>): string[] {
  return [...new Set(extractMoney(text))]
    .filter((num) => allowed.has(num) && !money.has(num))
    .map((num) => `a count given a dollar sign: $${num}`);
}
