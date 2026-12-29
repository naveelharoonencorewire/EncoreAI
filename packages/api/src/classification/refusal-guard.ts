import type { IntentName, PortfolioView } from '@nudge/shared';
import { pickIntent } from './keyword-intent';

// a wrong refusal is the most damaging misroute here and nothing downstream catches it, so this is asymmetric on purpose

// kept tight, every word has a tool or a whisper feed behind it, so widening it widens what can override a refusal
const ACCOUNT_TOPIC =
  /\b(margin|margins|profit|profitab\w*|pricing|price|prices|discount\w*|revenue|sales|selling|sold|spend|spending|order|orders|ordered|invoice|invoices|return|returns|stock|inventory|trend|trending|best sell\w*|top items?)\b/;

// the half that stops the guard hijacking a correct refusal, without it "price of bitcoin" would become pricing
const ACCOUNT_REFERENCE = /\b(they|them|their|theirs|this account|that account|this customer|that customer)\b/;

const WHOLE_BOOK = /\b(my|our)\b[\w\s'-]*\b(accounts?|customers?|clients?|book|portfolio|territory)\b/;

// asking Nudge to DO something with the book is a task and stays refused, since the guard must not turn one into a lookup
const A_TASK =
  /\b(email|e-mail|send|write|draft|call|phone|text|message|schedule|arrange|create|add|remove|delete|update|export|print|invite|remind)\b/;

// "book" is the rep's own word for their accounts, so only the verb sense is a task and it needs an article to be one
const BOOK_A_THING = /\bbook\s+(a|an|the)\b/;

const A_THING_THEY_SELL =
  /\b(sensor|sensors|drive|drives|vfd|vfds|starter|starters|plc|plcs|hmi|hmis|controller|controllers|relay|relays|contactor|contactors|breaker|breakers|panel|panels|enclosure|enclosures|motor|motors|cable|cables|conduit|fuse|fuses|light|lights|lighting|luminaire|luminaires|fixture|fixtures|control|controls|switch|switches|disconnect|disconnects|gearbox|conveyor|conveyors|pump|pumps|fan|fans|compressor|compressors|guard|guards|interlock|interlocks|scanner|scanners|curtain|curtains|machine|machines|machinery|line|lines)\b/;

const WHICH_TO_USE =
  /\b(use|used|using|specify|specified|select|selecting|choose|choosing|pick|recommend|recommended|suit|suited|fit|fits|need|needed|install|installed|detect|detecting|protect|stop|stopping|fix|fixing)\b/;

const VIEWS: [RegExp, PortfolioView][] = [
  [/\b(fall\w*|declin\w*|drop\w*|shrink\w*|losing|lost|slipping)\b/, 'declines'],
  [/\b(target\w*|opportunit\w*|prioriti\w*|grow|growth|potential|win|gain)\b/, 'opportunity'],
  [/\b(type|types|kind|kinds|segment\w*|mix)\b/, 'type_mix'],
  [/\b(smallest|lowest|bottom)\b/, 'smallest'],
  [/\b(largest|biggest|top|highest)\b/, 'largest'],
];

export interface GuardedIntent {
  intent: IntentName;
  overridden: boolean;
  portfolioView?: PortfolioView;
}

// all three have to hold, any two lets through questions that should stay refused
export function guardRefusal(modelIntent: IntentName, text: string, customerName: string | null): GuardedIntent {
  if (modelIntent !== 'unsupported_request') return { intent: modelIntent, overridden: false };

  const t = text.toLowerCase();
  if (!customerName) return wholeBook(modelIntent, t);
  if (!ACCOUNT_TOPIC.test(t)) return { intent: modelIntent, overridden: false };

  const refersToAccount = ACCOUNT_REFERENCE.test(t) || t.includes(customerName.toLowerCase());
  if (!refersToAccount) return { intent: modelIntent, overridden: false };

  // safe to use the keyword router now the question is known to be account-scoped
  return { intent: pickIntent(t), overridden: true };
}

function wholeBook(modelIntent: IntentName, t: string): GuardedIntent {
  if (!WHOLE_BOOK.test(t)) return aTradeQuestion(modelIntent, t);
  if (A_TASK.test(t) || BOOK_A_THING.test(t)) return { intent: modelIntent, overridden: false };
  const view = VIEWS.find(([pattern]) => pattern.test(t))?.[1] ?? 'assignments';
  return { intent: 'portfolio', overridden: true, portfolioView: view };
}

function aTradeQuestion(modelIntent: IntentName, t: string): GuardedIntent {
  if (A_TASK.test(t)) return { intent: modelIntent, overridden: false };
  if (!A_THING_THEY_SELL.test(t) || !WHICH_TO_USE.test(t)) return { intent: modelIntent, overridden: false };
  return { intent: 'industry_knowledge', overridden: true };
}
