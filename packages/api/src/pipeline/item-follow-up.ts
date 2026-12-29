import { normaliseSpokenSalesQuestion } from '@nudge/shared';
import type { Classification, ConversationState } from '@nudge/shared';
import { codesEndingIn, itemTokens } from '../tools/item-words';
import type { PipelineResult } from './pipeline-result';
import type { TurnContext } from './turn-context';

type Held = NonNullable<ConversationState['heldItems']>;

function itemTotalHint(customerName: string | null, item: { itemCode?: string; itemQuery?: string }): Classification {
  return {
    intent: 'order_history',
    confidence: 1,
    entities: {
      customerName,
      productName: null,
      period: null,
      region: null,
      itemCode: item.itemCode ?? null,
      invoiceNumber: null,
      itemQuery: item.itemQuery ?? null,
      latestInvoice: false,
      itemTotal: true,
    },
    missingRequiredFields: [],
    requiresClarification: false,
    clarificationQuestion: null,
    candidateIntents: [],
    recommendedTool: 'GetInvoiceOrSkuHistory',
  };
}

const ACCOUNT = String.raw`(?:(?:customer|account)\s+(?:(?:number|no\.?|id)\s+)?)?#?(\d{5,12})`;
// "how much <item> did <account number> buy", with the account number given in place of a name
const ITEM_THEN_ACCOUNT = new RegExp(
  String.raw`\bhow much\s+(?:of\s+)?(.+?),?\s+(?:did|has|have)\s+(?:we\s+sell\s+(?:to\s+)?)?${ACCOUNT},?\s+(?:buy|bought|purchase|purchased|order|ordered)\b`,
  'i',
);
// "for customer <number>, how much <item> did they buy"
const ACCOUNT_THEN_ITEM = new RegExp(
  String.raw`\b(?:for|from)\s+${ACCOUNT}\b[\s\S]*?\bhow much\s+(?:of\s+)?(.+?),?\s+(?:did|has|have)\s+(?:they|we|you)\s+(?:buy|bought|purchase|purchased|order|ordered|sell|sold)\b`,
  'i',
);

// an item total for an account named by its number, read from the words, since the classifier reads a bare number as no account
export function accountItemTotalHint(text: string): Classification | null {
  const said = normaliseSpokenSalesQuestion(text);
  const first = ITEM_THEN_ACCOUNT.exec(said);
  const other = first ? null : ACCOUNT_THEN_ITEM.exec(said);
  const item = (first?.[1] ?? other?.[2] ?? '').trim().replace(/[,.]+$/, '');
  const number = first?.[2] ?? other?.[1];
  if (!number || !item || /^(?:did|they|we|it|that|this)$/i.test(item)) return null;
  return itemTotalHint(number, { itemQuery: item });
}

// the item total held from this account's last answer, while the conversation is still on it
export function heldItemsFor(state: ConversationState): Held | null {
  const held = state.heldItems;
  if (!held || state.lastIntent !== 'order_history' || state.activeCustomer?.custId !== held.custId) return null;
  return held;
}

// another account, or the account's own figures, is a new question rather than one about the item just answered
const ELSEWHERE =
  /\b(?:customer|account)\s+#?\d|\b\d{5,12}\b|\b(?:total|overall|all|account|annual)\s+(?:sales|revenue|spend)\b|\b(?:revenue|margin|gross profit|briefing|brief me|trend(?:ing)?|opportunit(?:y|ies)|whispers?)\b/i;
// a short follow-up that only moves the period: "and over the last twelve months?", "how about both", "what's the difference between ..."
const PERIOD_FOLLOW_UP =
  /^(?:and|or|also|so|what about|how about|over|for|in|during|same|show me|give me|what(?:'s| is| was) the difference|compare|both)\b|\b(?:that|it|those|these|both|same item)\b/i;
const NAMES_A_PERIOD =
  /\b(?:this year|all year|year to date|ytd|(?:last|past|previous|prior|trailing) (?:12|twelve) months|rolling year|both|(?:19|20)\d{2}|last year|january|february|march|april|may|june|july|august|september|october|november|december|quarter|q[1-4])\b/i;
// the orders, invoices or dates behind an item are its history, never its total, unless "how much" or "how many" is asked
const NAMES_LINES = /\b(?:invoices?|orders|order lines?|lines|history|when|dates?|last (?:bought|ordered|purchased|order))\b/i;
export const asksForLines = (text: string): boolean => NAMES_LINES.test(text) && !/\bhow (?:much|many)\b/i.test(text);
// "our prefix for it is THH" gives the start of their codes, which keeps the size already asked for
const PREFIX_GIVEN = /\bprefix\b[\s\S]*?\b(?:is|was|would be)\s+(?:actually\s+)?([a-z](?:[\s.-]*[a-z0-9]){1,9})\s*[.!?]*$/i;

// a follow-up on the item total just answered, read as that item again, one of its codes, or the size asked with the prefix given
export function heldItemHint(text: string, state: ConversationState): Classification | null {
  const held = heldItemsFor(state);
  if (!held) return null;
  const said = text.replace(/’/g, "'").trim();
  const prefix = PREFIX_GIVEN.exec(said);
  if (prefix) {
    const size = itemTokens(held.phrase).find((t) => /^\d+$/.test(t));
    return itemTotalHint(null, { itemQuery: `${prefix[1].replace(/[\s.-]+/g, '')}${size ? ` ${size}` : ''}` });
  }
  if (ELSEWHERE.test(said) || asksForLines(said)) return null;
  // a size named that the code does not have ("size twelve in white" among the 500 MCM codes) is not that code
  const size = itemTokens(said).find((t) => /^\d+$/.test(t));
  const sized = size ? held.codes.filter((c) => new RegExp(`^[A-Z]+${size}(?!\\d)`, 'i').test(c)) : held.codes;
  const narrowed = sized.length > 1 ? codesEndingIn(sized, itemTokens(said)) : [];
  if (narrowed.length === 1) return itemTotalHint(null, { itemCode: narrowed[0] });
  const words = said.split(/\s+/).length;
  if (words <= 14 && NAMES_A_PERIOD.test(said) && PERIOD_FOLLOW_UP.test(said)) {
    return itemTotalHint(null, held.ask ? { itemCode: held.ask } : { itemQuery: held.phrase });
  }
  return null;
}

const ASKS_FOR_THE_CODES =
  /\b(?:what|which)\s+(?:are|were)\s+(?:those|these|the)\b[\s\S]*\b(?:item codes?|skus?|codes)\b|\b(?:read|tell|show|give|list|name)\s+(?:me\s+)?(?:those|these|the)\b[\s\S]*\b(?:item codes?|skus?)\b|\bwhat\s+(?:those|these|the)\s+(?:[\w-]+\s+)?(?:item codes?|skus?)\s+(?:are|were)\b|\bwhich colou?rs\b/i;

// each code's own figures, asked as its prices, amounts or numbers, the other codes, or a breakdown ("their sales" alone is the account's)
const ASKS_FOR_EACH =
  /\b(?:their|the|those|these|each|individual)\s+(?:prices?|amounts?|figures|numbers)\b|\bprices?\b|\bbreak(?:\s+(?:it|that|them))?\s*(?:down|out)\b|\bbreakdown\b|\bfor each\b|\bhow much (?:was|were|did) (?:each|the others?|the other)\b|\bother (?:\w+ )?(?:item )?codes\b/i;

function sharedStart(codes: readonly string[]): string {
  let start = codes[0] ?? '';
  for (const code of codes) while (!code.startsWith(start)) start = start.slice(0, -1);
  return start;
}

// "what are those item codes" or "and their prices" says each code behind the total just answered with its own sales and units, from the same read
export async function heldCodesListed(ctx: TurnContext): Promise<PipelineResult | null> {
  const { state, spans, mark, timed, scope } = ctx;
  const held = heldItemsFor(state);
  const account = state.activeCustomer;
  const asked = ctx.text.replace(/’/g, "'");
  if (!held?.ask || !account || held.codes.length < 2 || ELSEWHERE.test(asked)) return null;
  if (!ASKS_FOR_THE_CODES.test(asked) && !ASKS_FOR_EACH.test(asked)) return null;
  if (!scope.custIds.includes(held.custId)) return null;
  const { tools, answers, validator, stateStore } = ctx.deps;
  // after one code was picked out ("the green one") the others are the family's, the start every held code shares
  const shared = sharedStart(held.codes);
  const ask = held.codes.includes(held.ask) && shared.length >= 2 ? shared : held.ask;
  const res = await timed('tool', 'ok', () =>
    tools.runHistory({ customer: account, scope, itemCode: ask, invoiceNumber: null, itemTotal: true, between: held.between }),
  );
  if (res.status !== 'total') return null;
  mark('classify', 'ok', `each code behind the item total just answered, ${ask}, with its own figures`);
  const answer = answers.itemTotal(res.total, true);
  const v = validator.validateItemTotal(answer, res.total);
  mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
  stateStore.save(state);
  return {
    outcome: 'answered',
    answer,
    clarificationQuestion: null,
    clarificationOptions: [],
    asOf: res.total.asOf,
    intent: 'order_history',
    tool: 'GetInvoiceOrSkuHistory',
    resolvedCustId: held.custId,
    resolvedCustomerName: account.name,
    spans,
    llmCalls: [],
  };
}
