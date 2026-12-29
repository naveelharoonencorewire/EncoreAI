import type { IntentName, WhisperCategory } from '../intents';
import type { Period } from './classification';
import type { CustomerRef, GeneratedAnswer, SpokenItem, WhisperBundle } from './whisper';
import type { PermissionScope } from './permission';
import type { JobFacts } from './job-facts';
import type { SavingRange } from './saving-range';
import type { IncentiveFindings } from './incentives';
import type { IncumbentFindings } from './incumbent';
import type { FollowUp } from './also-asked';
import type { AnswerFraming } from './answer-framing';
import type { HeldProduct, ResearchNeeds, SourceLink } from './research';
import type { HeldLists } from './list-follow-up';
import type { AmountBounds, BookRange, BookWindow } from './portfolio';
import type { GroupView, PeriodWindow } from './group-performance';
import type { InPassing, MemoryNote, TurnNote } from './conversation-memory';
import { spokenAccountNameKey } from './account-name-numbers';

export interface PendingClarification {
  question: string;
  expecting:
    | 'intent'
    | 'customer'
    | 'period'
    | 'product'
    | 'site'
    | 'source'
    | 'quote_order'
    | 'goal'
    | 'place'
    | 'qualifier'
    | 'saving_source'
    | 'incentive_lookup'
    | 'web_lookup';
  candidates?: string[];
  originalText?: string;
  // which answer asked where the saving comes from or whether to look up incentives, so the reply resumes that one
  resume?: 'visit_brief' | 'money_case';
  // the words several of their accounts start with, when the source was asked of all of them at once
  several?: string;
  // the company matching nothing in the book that the accounts offered were read from, looked up on the web if the rep picks that instead
  orWeb?: string;
  // what a research question asked of the company, since a spoken one carried it in the tool call and the reply that resumes it carries none
  reading?: { needs: ResearchNeeds | null; site: string | null };
  // the question was on its way to a profile and call plan, which a yes resumes, since the resumed turn is read again as a lookup
  profiled?: boolean;
}

const FILLER =
  /^(it|its|it's|that|this|for|the|a|an|is|to|of|with|customer|account|company|name|called|please|thanks|thank|you|yeah|yes|ok|okay|and|about|on|at|my|lets|let's)$/i;

export function isSlotFillReply(text: string, filled: string | null): boolean {
  if (!filled) return false;
  const rest = text.toLowerCase().split(filled.toLowerCase()).join(' ');
  const words = rest.split(/[^a-z0-9']+/i).filter(Boolean);
  return words.every((w) => FILLER.test(w));
}

// siteFromReply strips stopwords and returns whatever is left
const NOT_A_SITE =
  /\b(what|which|how|why|when|who|whose|show|tell|give|list|compare|research|sales|revenue|margin|orders?|returns?|opportunit\w*|brief|price|pricing|trend|items?)\b/i;

export function looksLikeSiteReply(text: string): boolean {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 6) return false;
  return !NOT_A_SITE.test(text);
}

export function siteFromReply(text: string): string | null {
  const cleaned = text
    .replace(/\b(site|plant|facility|branch|factory|works|location)\b/gi, ' ')
    .replace(/\b(the|a|an|at|in|is|it|its|it's|one|we|are|going|to|visiting|im|i'm|i)\b/gi, ' ')
    .replace(/[^A-Za-z0-9&'. -]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export const CLARIFY_LIMIT = 2;

export const NO_ACCOUNT_TO_ASK_ABOUT =
  "I keep asking which account and I don't think there is one. If you meant one of yours, say the name and I'll pick it up. If you're asking about a customer in general, ask me the same question without naming anyone and I'll answer it from what is known about the trade.";

// the agreed ceiling on how long Nudge speaks for in one answer
export const SPOKEN_SECONDS_BUDGET = 60;
// ordinary speech runs at about 150 words a minute
export const SPOKEN_WORDS_PER_SECOND = 2.5;

export function spokenSeconds(text: string): number {
  return text.split(/\s+/).filter(Boolean).length / SPOKEN_WORDS_PER_SECOND;
}

// rendered already so serving them introduces no figure the answer did not carry
export interface PendingMore {
  lines: string[];
  noun: string;
  items?: SpokenItem[];
}

export interface PendingPage {
  category: WhisperCategory | null;
  startAt: number;
  // the turn that held it, so a page is dropped once another answer has come between it and a bare "more"
  turn?: number;
}

export interface PendingBook {
  view: string;
  groupQuery: string | null;
  startAt: number;
  turn?: number;
  // or the rest of a 7 day ranking would be read from the 12 month one
  window?: BookWindow | null;
  range?: BookRange | null;
  amounts?: AmountBounds | null;
  // or page two of the largest industrial accounts is read from every type, and the two group gap view from one group
  customerType?: string | null;
  otherGroupQuery?: string | null;
}

// kept apart from accepting a follow-up so neither swallows the other
const MORE =
  /^\s*(more|tell me more|the rest|and the rest|read the rest|what else|keep going|carry on|go on|next|(?:(?:can|could) you )?list the others|what else (?:have )?you got(?: for me)?)\b[\s.!?]*$/i;

export function asksForMore(text: string): boolean {
  return MORE.test(text);
}

// only a pronoun may follow, since "tell me more about Greenheck" names an account and is a question of its own
const ABOUT_THE_ONE = String.raw`(?:\s+(?:on|about|for|with)\s+(?:them|him|her|it|that|this|those|these|(?:this|that|the)\s+(?:customer|account|company|one)))?`;
const DEEPER = new RegExp(
  String.raw`^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:` +
    [
      String.raw`(?:give|get|show)\s+me\s+(?:some\s+)?more(?:\s+(?:information|info|details|data|insight|insights))?`,
      String.raw`tell\s+me\s+more\s+about\s+(?:them|him|her|it|that|this|those|these|(?:this|that|the)\s+(?:customer|account|company|one))`,
      String.raw`(?:anything|something)\s+else`,
      String.raw`what\s+else(?:\s+(?:should|do|can|could|would)\s+(?:i|you)\s+(?:know|tell\s+me|have|see|show\s+me|look\s+at))?`,
      String.raw`(?:do\s+you\s+have|have\s+you\s+got|is\s+there)\s+any\s+(?:other|more)\s+(?:information|info|details|data|insight|insights)`,
      String.raw`what\s+other\s+(?:information|info|details|data|insights?)\s+(?:do\s+you\s+have|have\s+you\s+got|is\s+there|can\s+you\s+give\s+me)`,
      String.raw`(?:go|dig|drill)\s+(?:deeper|further|down)`,
      String.raw`more\s+(?:information|info|details|insight|insights)`,
    ].join('|') +
    String.raw`)${ABOUT_THE_ONE}(?:\s+please)?[\s.!?]*$`,
  'i',
);

// the longer ways of asking for more, which go deeper into what the account has not been told and skip the router
export function asksToGoDeeper(text: string): boolean {
  return DEEPER.test(text);
}

// the whole message only, since "a shorter summary of their margins" asks a question of its own
const SHORTER = new RegExp(
  String.raw`^\s*(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:` +
    [
      String.raw`(?:give|get|show|send)\s+me\s+(?:a|the)\s+(?:(?:more|much|a\s+lot|a\s+bit)\s+)?(?:shorter|condensed|briefer|quicker|tighter|summari[sz]ed|short|brief|quick)\s+(?:version|summary|one|take)(?:\s+of\s+(?:it|that|this))?`,
      String.raw`(?:make|keep)\s+(?:it|that|this)\s+(?:shorter|briefer|short|brief|tighter)`,
      String.raw`(?:shorten|condense|summari[sz]e)\s+(?:it|that|this)(?:\s+(?:down|up))?`,
      String.raw`(?:sum|boil)\s+(?:it|that|this)\s+(?:up|down)`,
      String.raw`(?:too\s+long|tl;?dr|in\s+(?:short|brief|a\s+nutshell)|the\s+short\s+version|just\s+the\s+(?:headlines|highlights|key\s+points))`,
    ].join('|') +
    String.raw`)(?:\s+please)?[\s.!?]*$`,
  'i',
);

// asks for the last answer again in fewer words, which is a reshaping of what was said and never a new question
export function asksForShorter(text: string): boolean {
  return SHORTER.test(text);
}

// the model sees only what was just said, so every figure in the shorter version is one a tool already served
export const CONDENSE_BRIEF = [
  'A sales rep asked for a shorter version of the answer a sales assistant just gave them.',
  'Write its main point in one or two plain sentences, in the same voice, speaking to the rep.',
  'Use only the figures, names and facts in the answer, each written exactly as it appears there. Add nothing and work nothing out.',
  'The answer may stop mid-sentence where it was cut short. Leave that sentence out.',
  'Reply with the shorter version only.',
].join('\n');

// whole sentences from the start of what was said, without the one cut short where the note was clipped
export function leadSentences(said: string, count = 2): string {
  const sentences = String(said ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z$0-9"'])/);
  return sentences
    .filter((s) => /[.!?]$/.test(s) && !s.endsWith('...'))
    .slice(0, count)
    .join(' ');
}

// one answer given about an account, by the kind of view it was, so more reaches for what is unread
export interface ServedView {
  view: FollowUp;
  turn: number;
  // read by going deeper and found holding nothing, so it is never read again and never counted as given
  empty?: boolean;
}

const DETAIL =
  /^\s*(why|why\s+(does|is|would)\s+(that|it|this)\s+matter|so what|what should i do|what do i do( about (that|it|this))?|what now|what next|where('?s| is| did) (that|it|this) (from|come from)|what('?s| is) (the |your )?source|how do you know|how confident are you|show (me )?(the )?(detail|details|working)|more detail|the detail)\b[\s.!?]*$/i;

export function asksForDetail(text: string): boolean {
  return DETAIL.test(text);
}

export interface LastGroupAsk {
  view: GroupView;
  window: PeriodWindow | null;
  between: BookRange | null;
  groupQuery: string | null;
  topN: number | null;
  leaveOut: string[];
}

const LEAVE_OUT =
  /^\s*(?:(?:please|ok(?:ay)?|and|now|so|just)[\s,]+)?(?:ignore|exclude|leave out|leave off|drop|skip|forget(?: about)?|take out|remove|without|minus|not counting|except(?: for)?)\s+(?:the\s+)?(.+?)(?:\s+(?:from|out of|off) (?:that|the|this) (?:list|one))?[\s.!?]*$/i;

// the words a rep gives for what to leave out of the list just shown, or null when the turn asks no such thing
export function leftOutOfTheList(text: string): string | null {
  return LEAVE_OUT.exec(String(text ?? ''))?.[1]?.trim() || null;
}

const singular = (s: string): string => s.trim().toLowerCase().replace(/s$/, '');

// the group shown that the words name, whole or by its start, so "lubricant" and "power gen" both land
export function shownGroupNamed(shown: readonly string[], words: string): string | null {
  const said = singular(words);
  if (said.length < 3) return null;
  return shown.find((g) => singular(g) === said) ?? shown.find((g) => said.length >= 4 && g.toLowerCase().startsWith(said)) ?? null;
}

// what an item total was read for: a code, words, or the categories picked together
export interface ItemTotalAsked {
  itemCode: string | null;
  itemQuery: string | null;
  categories: string[] | null;
}

export interface ConversationState {
  pendingVisualOffer?: boolean;
  offeredVisuals?: string[];
  // the latest answer's chart is saved under the same scope fingerprint as the rest of the conversation
  pendingChart?: {
    chart: import('./answer-chart').AnswerChart;
    custId: number | null;
    account: string | null;
    intent: IntentName;
  } | null;
  sessionId: string;
  permissionScope: PermissionScope;
  activeCustomer: CustomerRef | null;
  // a company outside the book just answered about, so "we're calling on ENS" next turn means it, with no asking which
  outsideCompany?: string | null;
  // the trade question just answered, so "how might that affect them" next turn can ask the trade what "that" was
  tradeAsked?: string | null;
  // a plan held while the rep is asked whether the search found the company they meant
  heldCompanyAnswer?: { company: string; meant: string; answer: GeneratedAnswer } | null;
  // companies outside the book the rep has let the web be searched for in this conversation, so a follow-up about one is not asked again
  webCleared?: string[];
  activeCategory: WhisperCategory | null;
  activeRegion: string | null;
  activePeriod: Period | null;
  lastIntent: IntentName | null;
  lastGroupView?: GroupView | null;
  // the product groups the last group answer listed, first shown first, so "that group" next turn has something to point at
  groupsShown?: string[] | null;
  // the group view last answered and its period, so "ignore lubricants" next turn asks the same list again without that group
  lastGroupAsk?: LastGroupAsk | null;
  // the groups that list left out for moving too little, so leaving one out again is answered here, before anything reads it as a new question
  groupsBelowFloor?: string[] | null;
  grainNotesSaid?: number;
  // the words the last period answer was read from, which a spoken follow-up naming no period keeps
  periodAsked?: string | null;
  // the item total just given, so asking what period it covers is answered from its own period and date, and another period asks the same items again
  lastItemTotal?: { turn: number; custId: number; covers: string; period: string | null; asOf: string; asked?: ItemTotalAsked } | null;
  monthFlagsShown?: string[] | null;
  lastBundle: WhisperBundle | null;
  pendingClarification: PendingClarification | null;
  // the list actually shown, which can differ from the slot's own candidates
  offeredOptions?: string[];
  spokenChoiceOffset?: number;
  pendingFollowUp: FollowUp[] | null;
  pendingMore: PendingMore | null;
  // the item total just asked, so a follow-up naming a colour, a code, a prefix or only a period stays on the same items, account and dates
  heldItems?: {
    custId: number;
    // the item words asked, kept when nothing matched so a prefix given next keeps the size they named
    phrase: string;
    // the code or code prefix answered, which a follow-up re-asks; null when nothing matched
    ask: string | null;
    codes: string[];
    between: { from: string; to: string; said: string } | null;
  } | null;
  pendingPage: PendingPage | null;
  pendingBook?: PendingBook | null;
  // the goal of the plan for the week last answered, so a goal named next switches the plan without asking which account
  planShown?: string | null;
  // the account a list's top row put in play for the turn after, which the rep never named, so a goal button then still means the plan
  pickedAccount?: string | null;
  heldList?: HeldLists | null;
  // turns since the held list was shown, so a list from long ago is not what "those" or "which customer" reaches for
  listAge?: number;
  // asking for the next few names no span and the model sends only where to start
  heldWindow?: BookWindow | null;
  heldRange?: { range: BookRange | null; amounts: AmountBounds | null } | null;
  pendingDetail: AnswerFraming | null;
  pendingSources?: SourceLink[] | null;
  heldProduct?: HeldProduct | null;
  // the product group whose opportunities were just ranked, so "across all customers" next turn keeps to it
  bookGroup?: string | null;
  clarifyStreak: number;
  recentAsked?: string[];
  // the rep's turns so far in this session, which is what a served view's turn is counted against
  turnNo?: number;
  // by cust_id, what each account has been answered with this session
  served?: Record<number, ServedView[]> | null;
  // the accounts answered about, newest last, so "both" or "those 2 customers" means the last two of them
  accountsAnswered?: CustomerRef[] | null;
  // the accounts one turn answered together, so "compare their sales" next turn means all of them
  accountsTogether?: { turn: number; accounts: CustomerRef[] } | null;
  // the last few typed turns and a note of what the rep is after, read by the router and the answer writer as context only
  turnNotes?: TurnNote[] | null;
  // what the rep said out loud in a turn the voice model answered with no tool, after the turn numbered, read by the note and the job reading only
  inPassing?: InPassing[] | null;
  memoryNote?: MemoryNote | null;
  // what the rep has said about each account's job, under jobKey, read by code from the rep's words and kept across a restart
  jobFacts?: Record<string, JobFacts> | null;
  // the saving worked out for each account's job under jobKey, so a second brief reuses it and does not search again
  savingRanges?: Record<string, SavingRange> | null;
  // the incentive programs looked up for each account's job under jobKey, kept for the conversation like the saving
  incentives?: Record<string, IncentiveFindings> | null;
  // the comparison with the maker each account is on today under jobKey, searched once the rep names it and kept like the incentives
  incumbents?: Record<string, IncumbentFindings> | null;

  // set once the thread has been read for the account a restarted process forgot, so it is read once a session and not once a turn
  restoreTried?: boolean;
  updatedAt: string;
}

// a clarification option is shown with the customer type so accounts of the same name can be told apart, and that suffix is not part of any name
export function withoutTypeLabel(text: string): string {
  return text.replace(/\s*\([^()]*\)\s*$/, '').trim();
}

const ACCOUNT_IN_LABEL = /\baccount\s+([A-Za-z0-9][A-Za-z0-9-]*)\s*\)\s*$/i;

export function accountNumberIn(text: string): string | null {
  return ACCOUNT_IN_LABEL.exec(String(text ?? ''))?.[1] ?? null;
}

// a name that is nothing but an account number, as "10284", "#10284" or "customer id 10284"
const ONLY_A_NUMBER = /^\s*(?:(?:the\s+)?(?:account|acct|customer|cust)\.?\s*)?(?:(?:id|number|no\.?|num)\s*)?#?\s*(\d[A-Za-z0-9-]*)\s*$/i;

export function accountNumberGiven(name: string): string | null {
  return ONLY_A_NUMBER.exec(String(name ?? ''))?.[1] ?? null;
}

// a number in a question after a word naming it as an account's, so "the last 3 months for this customer" gives none
const NUMBER_SAID =
  /\b(?:account|acct|customer|cust)\.?(?:\s+(?:with|of))?(?:\s+(?:the\s+)?(?:id|number|no\.?|num))?\s*(?:is\s+)?#?\s*(\d[A-Za-z0-9-]*)\b|\bid\s*(?:is\s+)?#?\s*(\d[A-Za-z0-9-]*)\b/i;

export function accountNumberSaid(text: string): string | null {
  const m = NUMBER_SAID.exec(String(text ?? ''));
  return m ? (m[1] ?? m[2] ?? null) : null;
}

// a question whose whole subject is a number, as "tell me about 10046", with a year and a product number left out
const ABOUT_A_NUMBER = /\b(?:about|on|for|of|into|with)\s+#?(\d[\d-]*)\s*[?.!]*\s*$/i;
const NAMES_A_PRODUCT = /\b(?:item|items|sku|skus|part|parts|product|products|catalog|model|upc|invoice|order|quote|po)\b/i;

export function numberAskedAbout(text: string): string | null {
  const s = String(text ?? '');
  const m = ABOUT_A_NUMBER.exec(s);
  if (!m || NAMES_A_PRODUCT.test(s) || (s.match(/\d+/g) ?? []).length > (m[1].match(/\d+/g) ?? []).length) return null;
  return /^(?:19|20)\d\d$/.test(m[1]) ? null : m[1];
}

export function optionName(text: string): string {
  return accountNumberIn(text) ? String(text).trim() : withoutTypeLabel(text);
}

// an accented letter typed plain is the same letter, where dropping it would turn one word of a name into two or a misspelling
export function withoutAccents(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '');
}

export function forMatching(s: string): string {
  return withoutAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mentionsName(text: string, name: string): boolean {
  const t = forMatching(text);
  const n = forMatching(name);
  if (t.length === 0 || n.length === 0) return false;
  if (t.includes(n) || n.includes(t)) return true;
  // a rep types a fragment and the model answers with the full account name, so one distinctive word in common is enough
  return n
    .split(' ')
    .filter((w) => w.length > 3 && !/^(?:incorporated|corporation|company|limited)$/.test(w))
    .some((w) => t.includes(w));
}

const OPTION_ORDINAL: Array<[RegExp, number]> = [
  [/\b(?:first|1st|top)\b|^\s*1\s*$/i, 0],
  [/\b(?:second|2nd)\b|^\s*2\s*$/i, 1],
  [/\b(?:third|3rd)\b|^\s*3\s*$/i, 2],
];

// the model takes the first for a reply naming none
export function choseCandidate(text: string, chosen: string, candidates: readonly string[]): boolean {
  const at = candidates.findIndex((c) => forMatching(withoutTypeLabel(c)) === forMatching(withoutTypeLabel(chosen)));
  if (at < 0) return true;
  const said = forMatching(text).split(' ');
  const others = new Set(candidates.filter((_, i) => i !== at).flatMap((c) => forMatching(withoutTypeLabel(c)).split(' ')));
  const own = forMatching(withoutTypeLabel(candidates[at]))
    .split(' ')
    .filter((w) => w.length > 1 && !others.has(w));
  if (own.some((w) => said.includes(w))) return true;
  return OPTION_ORDINAL.some(([re, i]) => i === at && re.test(text));
}

const TURNS_DOWN_THE_OFFER = /\b(?:none|neither)\b|\bnot\s+(?:any\s+of\s+)?(?:those|these|them)\b/i;

export function turnsDownTheOffer(text: string): boolean {
  return TURNS_DOWN_THE_OFFER.test(text);
}

export function pickByLabel(text: string, candidates: readonly string[], spoken = false): string | null {
  const exact = candidates.filter((c) => forMatching(c) === forMatching(text));
  if (exact.length === 1) return exact[0];
  const numberName = spoken && !accountNumberGiven(text) ? spokenAccountNameKey(text) : null;
  if (numberName) {
    const numbered = candidates.filter((c) => spokenAccountNameKey(withoutTypeLabel(c)) === numberName);
    if (numbered.length > 0) return numbered.length === 1 ? numbered[0] : null;
  }
  // one name typed whole is that pick, though it starts every other name offered
  const named = candidates.filter((c) => forMatching(withoutTypeLabel(c)) === forMatching(text));
  if (named.length === 1) return named[0];
  // "none of those, I want another, they're a contractor" uses the type to describe the account it names, so it picks none of the offered
  if (turnsDownTheOffer(text)) return null;
  const said = ` ${forMatching(text)} `;
  const hits = candidates.filter((c) => {
    const label = forMatching(/\(([^()]*)\)\s*$/.exec(c)?.[1] ?? '');
    const type = label.replace(/\s*account\s+[a-z0-9-]+\s*$/, '').trim();
    const reply = forMatching(text)
      .replace(/^(?:(?:pick|choose|select|use|the|i (?:want|mean))\s+)+/, '')
      .replace(/\s+(?:one(?:\s+please)?|please)$/, '');
    const number = accountNumberIn(c);
    return (
      (type.length > 0 && reply === type) ||
      (label.length > 0 && said.includes(` ${label} `)) ||
      (number !== null && said.includes(` ${forMatching(number)} `))
    );
  });
  return hits.length === 1 ? hits[0] : null;
}

// only a whole selection reply is a number, since "sales over 2 years" is a new question
export function clarificationIndex(text: string): number | null {
  const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
  const match =
    /^(?:(?:please|pick|choose|select|use|the)\s+)*(?:(?:option|choice|number)\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:\s+(?:one|please))?[.!?]*$/i.exec(
      text.trim(),
    );
  if (!match) return null;
  const token = match[1].toLowerCase();
  return /^\d+$/.test(token) ? Number(token) - 1 : Math.max(words.indexOf(token), ordinals.indexOf(token));
}

const CORRECTION =
  /^\s*(?:(?:no|nope|nah|sorry)\b[\s,.!-]*)?(?:i\s+meant|i\s+mean|i\s+said|i\s+asked\s+about|it'?s|it\s+was(?:\s+actually)?(?:\s+(?:for|about))?|meant)\s+(.+?)[\s.!]*$/i;
const NO_THEN_NAME = /^\s*(?:no|nope|nah)\b[\s,.!-]+(.+?)[\s.!]*$/i;

// "no, I meant Adam Incorporated" names the account meant, and read whole it matches no account at all
export function correctedName(text: string): string | null {
  const explicit =
    /^\s*(?:(?:none of (?:those|these)|this is not the account I want)[.!?,]*\s+)(?:i(?:'m| am) looking for|i want)\s+(.+)$/i.exec(text);
  const looking = /^\s*i(?:'m| am) looking for\s+(.+)$/i.exec(text);
  const named = ((explicit ?? looking ?? CORRECTION.exec(String(text ?? '')) ?? NO_THEN_NAME.exec(String(text ?? '')))?.[1] ?? '')
    .replace(/^the\s+same\s+(?:account|customer|company)\s+as\s+before\b[\s,;:]*/i, '')
    .replace(/[.!?]\s+(?:they|it)(?:'re| are| is|'s)\b.*$/i, '')
    .replace(/\s*,?\s+not\s+.+$/i, '')
    .trim();
  return named.length > 0 && named.split(/\s+/).length <= 6 ? named : null;
}

const NAME_TOKENS_NEEDED = 0.5;

// their own records hold names with a typo in, and the model tidies it, which is not the same fault as naming a different account
export function answerNamesCustomer(text: string, name: string): boolean {
  const t = forMatching(text);
  const wanted = forMatching(name)
    .split(' ')
    .filter((w) => w.length > 2);
  if (wanted.length === 0) return true;
  const hit = wanted.filter((w) => t.includes(w)).length;
  return hit / wanted.length >= NAME_TOKENS_NEEDED;
}
