import {
  asksAboutQuotes,
  asksForBookQuotes,
  asksWhoToCallFirst,
  isGoalLabel,
  namesInTheWords,
  namesTheDistributor,
  planGoalReply,
} from '@nudge/shared';
import type { Classification, ConversationState, IntentName, PermissionScope, PlanGoal } from '@nudge/shared';
import type { PipelineDeps } from './turn-context';
import { ABOUT_THEM, ASKS_MORE } from './words';

const GOAL_INTENT: Partial<Record<PlanGoal, IntentName>> = {
  Revenue: 'revenue',
  Operations: 'operations',
  Pricing: 'pricing',
  Trending: 'trending',
  Monthly: 'monthly',
};

// a goal button's words with an account in play ask about that account, and the classifier reads "look for new issues" as its briefing
export function accountGoalHint(text: string, accountInPlay: string | null): Classification | null {
  if (!accountInPlay || !isGoalLabel(text) || /^\s*[1-6]\s*$/.test(text)) return null;
  const goal = planGoalReply(text);
  const intent = goal ? GOAL_INTENT[goal] : undefined;
  if (!intent) return null;
  return {
    intent,
    confidence: 1,
    entities: { customerName: accountInPlay, productName: null, period: null, region: null },
    missingRequiredFields: [],
    requiresClarification: false,
    clarificationQuestion: null,
    candidateIntents: [],
    // the monthly feed's flags come with last month's sales
    recommendedTool: intent === 'monthly' ? 'GetPeriodSales' : 'GetWhispersByCategory',
    alsoAsked: [],
  };
}

export async function bookQuotesHint(deps: PipelineDeps, text: string): Promise<Classification | null> {
  if (!asksForBookQuotes(text)) return null;
  const names = namesInTheWords(text);
  const own = names.length > 0 ? await deps.tools.distributorName().catch(() => null) : null;
  if (names.some((n) => !namesTheDistributor(n, own))) return null;
  return {
    intent: 'portfolio',
    portfolioView: 'open_quotes',
    confidence: 1,
    entities: { customerName: null, productName: null, period: null, region: null },
    missingRequiredFields: [],
    requiresClarification: false,
    clarificationQuestion: null,
    candidateIntents: [],
    recommendedTool: 'GetPortfolio',
    alsoAsked: [],
  };
}

export function weekPlanHint(goal: PlanGoal): Classification {
  return {
    intent: 'portfolio',
    portfolioView: 'week_plan',
    confidence: 1,
    entities: { customerName: null, productName: goal, period: null, region: null },
    missingRequiredFields: [],
    requiresClarification: false,
    clarificationQuestion: null,
    candidateIntents: [],
    recommendedTool: 'GetPortfolio',
    alsoAsked: [],
  };
}

// a plan for the week is the whole book's, so one naming an account or pointing at the one in play is that account's question
export async function namesAnAccount(deps: PipelineDeps, text: string, scope: PermissionScope): Promise<boolean> {
  if (ABOUT_THEM.test(text)) return true;
  const spelt = await deps.resolver.accountSpeltIn(text, scope).catch(() => ({ named: null }));
  return spelt.named !== null;
}

export async function accountQuotesHint(
  deps: PipelineDeps,
  text: string,
  state: ConversationState,
  scope: PermissionScope,
): Promise<Classification | null> {
  if (!asksAboutQuotes(text) || asksWhoToCallFirst(text) || asksForBookQuotes(text)) return null;
  const own = await deps.tools.distributorName().catch(() => null);
  const names = namesInTheWords(text).filter((n) => !namesTheDistributor(n, own));
  // a name of the account's own can hold an "and"
  const rest = names.reduce((t, n) => t.split(n).join(' '), text);
  if (ASKS_MORE.test(rest)) return null;
  let customerName: string | null = null;
  if (names.length === 0 && ABOUT_THEM.test(text) && state.activeCustomer) customerName = state.activeCustomer.name;
  if (names.length === 1) {
    const r = await deps.resolver.resolve(names[0], scope).catch(() => null);
    if (r?.status === 'resolved' && r.customer) customerName = r.customer.name;
  }
  if (!customerName) return null;
  return {
    intent: 'operations',
    confidence: 1,
    entities: { customerName, productName: null, period: null, region: null },
    missingRequiredFields: [],
    requiresClarification: false,
    clarificationQuestion: null,
    candidateIntents: [],
    recommendedTool: 'GetWhispersByCategory',
    alsoAsked: [],
  };
}
