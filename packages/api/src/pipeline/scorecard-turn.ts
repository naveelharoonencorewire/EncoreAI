import {
  asksBiggestConcern,
  asksForAction,
  asksForOpportunity,
  asksForPick,
  asksForScorecard,
  asksForTable,
  asksAboutBoth,
  asksToCompare,
  comparedNames,
  listOption,
  namesBetween,
  NEEDS_AN_ACCOUNT,
  pointsAtAnAccount,
  SCORECARD_MAX,
  SEARCH_THE_WEB,
  severalFrom,
} from '@nudge/shared';
import type { ConversationState, CustomerRef, IntentName, RevenueFact } from '@nudge/shared';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import type { PipelineResult } from './pipeline-result';
import { namesAShorterPeriod } from './words';

export async function serveScorecard(t: RoutedTurn, customers: CustomerRef[]): Promise<PipelineResult> {
  const { scope, askedText: text, state, timed, mark, annotate, out, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  const one = customers.length === 1 ? customers[0] : null;
  // the opportunity and the profit read need only the account, so they run beside the card under its span
  const [c, briefing, profit] = await timed('tool', 'ok', () =>
    Promise.all([
      tools.runScorecard({ customers, scope }),
      one && asksForOpportunity(text)
        ? tools.run({ tool: 'GetCustomerBriefing', customer: one, category: null, ranked: true, topN: 1, scope }).catch(() => null)
        : null,
      one && asksBiggestConcern(text) ? tools.runRevenue({ customer: one, scope, focus: 'profitability' }).catch(() => null) : null,
    ]),
  );
  annotate(`GetAccountScorecard for ${customers.map((x) => x.name).join(', ')}, as of ${c.asOf}`);
  const opportunity = briefing?.whispers[0]?.text ?? null;
  const card = answers.scorecard(c, customers.length > 1 || asksForTable(text), opportunity, text);
  let answer = card;
  if (customers.length > 1 && asksForPick(text)) answer = await timed('answer_gen', 'ok', () => answers.withPick(answer, c, text));
  if (one && asksForAction(text)) answer = await timed('answer_gen', 'ok', () => answers.withAction(answer, c, text));
  const netProfit: RevenueFact | null = profit?.facts.find((f) => f.key === 'net_profit') ?? null;
  const concerned = (a: typeof card): typeof card => (one && asksBiggestConcern(text) ? answers.withConcern(a, c, netProfit) : a);
  const added = answer !== card;
  answer = concerned(answer);
  const v = validator.validateScorecard(answer, c, [...(opportunity ? [opportunity] : []), ...(netProfit ? [netProfit.display] : [])]);
  mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
  // the pick and the action are model written, so one the check rejects is dropped and the card is served without it
  if (!v.ok && added) answer = concerned(card);
  out.gap = null;
  out.alsoAsked = [];
  if (one) state.activeCustomer = one;
  noteAnswered(state, customers);
  noteTogether(state, customers);
  state.lastIntent = intent;
  state.pendingClarification = null;
  state.clarifyStreak = 0;
  stateStore.save(state);
  return finishTurn(t, 'answered', answer, null, [], c.asOf, 'GetAccountScorecard', one?.custId ?? null);
}

// the accounts asked about in the order named, by held rows, spoken, whole or joined names, or "both" for the last two, and the compared names found in none
export async function accountsAsked(t: RoutedTurn): Promise<{ accounts: CustomerRef[]; missed: string[] }> {
  const { scope, voice, state } = t;
  const { resolver } = t.deps;
  // a compare resumed by the account picked for one of its names is read again from its own words, with the pick in place of that name
  const text = t.confirmedName && t.original && asksToCompare(t.original) ? t.original : t.text;
  let pick = text !== t.text ? t.confirmedName : null;
  const read: CustomerRef[] = [];
  const missed: string[] = [];
  const add = (c: CustomerRef | null | undefined): void => {
    if (c && read.length < SCORECARD_MAX && !read.some((x) => x.custId === c.custId)) read.push(c);
  };
  const compared = asksToCompare(text);
  // "the last two on that list" are rows already held with their ids, so they are taken as they are, with no lookup by name
  if (compared && t.onList?.kind === 'several' && state.heldList) {
    for (const e of severalFrom(state.heldList, t.onList.from, t.onList.count)) {
      add(
        typeof e.custId === 'number'
          ? { custId: e.custId, name: e.name, customerType: null, accountNumber: e.accountNumber ?? null }
          : (await resolver.resolve(listOption(e), scope).catch(() => null))?.customer,
      );
    }
  }
  for (const name of voice?.compared ?? [])
    add(inTalk(state, name) ?? (await resolver.comparedAccount(name, scope, state.activeCustomer ?? null, 'voice')));
  if (read.length < 2) for (const c of await resolver.accountsNamedIn(text, scope).catch(() => [] as CustomerRef[])) add(c);
  if (read.length < 2) {
    const whole = read.map((c) => c.name.toLowerCase());
    for (const name of [...(compared ? comparedNames(text) : []), ...namesBetween(text)]) {
      // part of a name already found whole, as "johnson" in JOHNSON AND SONS, is not another account
      if (read.length >= SCORECARD_MAX || whole.some((w) => w.includes(name.toLowerCase()))) continue;
      const found = inTalk(state, name) ?? (await resolver.comparedAccount(name, scope, state.activeCustomer ?? null));
      const picked = !found && pick ? (await resolver.resolve(pick, scope).catch(() => null))?.customer : null;
      if (picked) pick = null;
      if (found || picked) add(found ?? picked);
      else if (compared && !missed.includes(name)) missed.push(name);
    }
  }
  if (read.length < 2 && asksAboutBoth(text)) {
    const last = (state.accountsAnswered ?? []).slice(-2);
    if (last.length === 2) return { accounts: last, missed: [] };
  }
  // "compare their sales" straight after an answer about several accounts means those accounts, where "their" alone is the last one answered
  const together = state.accountsTogether;
  if (read.length < 2 && compared && pointsAtAnAccount(text) && together && together.turn === (state.turnNo ?? 0) - 1)
    return { accounts: together.accounts, missed: [] };
  return { accounts: read, missed };
}

// "compare their sales" asked while a compare's question about one of its names is open means the same accounts, so the question is asked again
export async function compareAskedAgain(t: RoutedTurn): Promise<PipelineResult | null> {
  const held = t.resuming;
  if (held?.expecting !== 'customer' || !held.originalText || !held.question || t.confirmedName || t.askedText === held.originalText)
    return null;
  if (!asksToCompare(held.originalText) || !asksToCompare(t.text) || !pointsAtAnAccount(t.text) || comparedNames(t.text).length > 0)
    return null;
  if ((await t.deps.resolver.accountsNamedIn(t.text, t.scope).catch(() => [] as CustomerRef[])).length > 0) return null;
  t.annotate(`"${t.text}" points back at the compare whose question about one name is still open, so it was asked again`);
  return finishTurn(
    t,
    'clarify',
    null,
    held.question,
    [...(held.candidates ?? []), ...(held.orWeb ? [SEARCH_THE_WEB] : [])],
    null,
    null,
    null,
  );
}

// the accounts this turn answered together, read by the next turn only
export function noteTogether(state: ConversationState, customers: readonly CustomerRef[]): void {
  state.accountsTogether = customers.length > 1 ? { turn: state.turnNo ?? 0, accounts: [...customers] } : null;
}

// "acme" after answers about ACME SUPPLY CO means that account, though another is called ACME outright
function inTalk(state: ConversationState, said: string): CustomerRef | null {
  const words = said.toLowerCase().split(/\s+/).filter(Boolean);
  const talked = [...(state.accountsAnswered ?? []), ...(state.activeCustomer ? [state.activeCustomer] : [])];
  const hits = talked.filter((c) => {
    const own = c.name.toLowerCase().split(/\s+/);
    return words.length > 0 && words.every((w, i) => own[i] === w);
  });
  return new Set(hits.map((c) => c.custId)).size === 1 ? hits[0] : null;
}

const CARD_INTENTS: ReadonlySet<IntentName> = new Set<IntentName>([
  'customer_briefing',
  'recommendation',
  'revenue',
  'revenue_facts',
  'trending',
  'trend_facts',
  'period_sales',
]);

const SHORTER_THAN_A_YEAR =
  /\b(?:last|this|past|previous)\s+(?:month|quarter|qtr|week)\b|\b(?:[1-9]|1[01]|one|two|three|four|five|six|seven|eight|nine|ten|eleven)\s+(?:days?|weeks?|months?)\b|\bmonth to date\b|\bmtd\b/i;

// the card holds 12 months and margin as a percent, so a compare asking a shorter period or the profit itself is answered for each account instead
export function answeredSideBySide(t: RoutedTurn): boolean {
  if (!asksToCompare(t.text) && (t.voice?.compared?.length ?? 0) < 2) return false;
  if (!NEEDS_AN_ACCOUNT.has(t.intent)) return true;
  if (SHORTER_THAN_A_YEAR.test(t.askedText)) return false;
  // several of the card's measures at once, or a pick between them, is what the card is for
  if (asksForScorecard(t.askedText) || asksForPick(t.askedText)) return true;
  return CARD_INTENTS.has(t.intent) && !/\bprofit\b|\bgp\b/i.test(t.askedText);
}

const MARGIN_WORDS = /\bgross profit\b|\bprofit\b|\bgp\b|\bmargins?\b/i;

// after a run of last-month questions the router carries the period onto "compare the gross profit between A and B", which names its own measure and no period
export function marginOverACarriedPeriod(t: RoutedTurn): boolean {
  return (
    ['period_sales', 'monthly'].includes(t.intent) &&
    MARGIN_WORDS.test(t.askedText) &&
    !/\bmonthly\b/i.test(t.askedText) &&
    !namesAShorterPeriod(t.askedText) &&
    !asksAboutBoth(t.askedText)
  );
}

// the revenue answer reads its focus and window from the classification, so all three are set, the intent with them
export function asTheirMargin(t: RoutedTurn): RoutedTurn {
  t.mark(
    'classify',
    'ok',
    'routed to a period the words do not name, while they name the margin, so answered as their margin over the year',
  );
  const classification = { ...t.turn.classification, intent: 'revenue_facts' as const, focus: 'margin' as const, periodWindow: undefined };
  return { ...t, intent: 'revenue_facts', turn: { ...t.turn, classification } };
}

// the accounts answered about, newest last, which "both" next turn reads
export function noteAnswered(state: ConversationState, customers: readonly CustomerRef[]): void {
  const ids = new Set(customers.map((c) => c.custId));
  state.accountsAnswered = [...(state.accountsAnswered ?? []).filter((c) => !ids.has(c.custId)), ...customers].slice(-ACCOUNTS_KEPT);
}

const ACCOUNTS_KEPT = 4;
