import type { WhisperCategory } from '../intents';
import { editDistance } from './heard-names';
import { asksWhoToCallFirst } from './portfolio';

// each goal is one kind of whisper, and everything is their own ranking across the kinds
export type PlanGoal = Extract<WhisperCategory, 'Revenue' | 'Operations' | 'Pricing' | 'Trending' | 'Monthly'> | 'everything';

export const PLAN_GOALS: ReadonlyArray<{ goal: PlanGoal; label: string; aim: string; said: RegExp }> = [
  {
    goal: 'Revenue',
    label: 'Increase revenue',
    aim: 'increase revenue',
    said: /\b(?:increas\w*|grow\w*|boost\w*|rais\w*)\s+(?:the\s+|my\s+|our\s+)?(?:revenue|sales)\b|\brevenue\b|\bsales\b|\bgrow\w*\s+(?:my|our)\s+bu\w{0,3}ness\b/,
  },
  {
    goal: 'Operations',
    label: 'Improve operational costs',
    aim: 'improve operational costs',
    said: /\boperation\w*|\b(?:operating|running)\s+costs?\b|\bcut\w*\s+(?:the\s+)?costs?\b|\bcosts?\b/,
  },
  {
    goal: 'Pricing',
    label: 'Recover price',
    aim: 'recover price',
    said: /\b(?:recover\w*|fix\w*|rais\w*|improv\w*)\s+(?:the\s+|my\s+|our\s+)?(?:price|prices|pricing|margins?)\b|\bpric(?:e|es|ing)\b|\bmargins?\b/,
  },
  { goal: 'Trending', label: 'Reverse trends', aim: 'reverse trends', said: /\btrend\w*|\brevers\w*|\bdeclin\w*/ },
  { goal: 'Monthly', label: 'Look for new issues', aim: 'look for new issues', said: /\bnew\s+issues?\b|\bissues?\b|\bproblems?\b/ },
  {
    goal: 'everything',
    label: 'Everything',
    aim: 'everything',
    said: /\beverything\b|\ball\s+of\s+(?:it|them)\b|\ball\s+(?:the\s+)?goals\b|\bthe\s+lot\b/,
  },
];

export const PLAN_GOAL_LABELS = PLAN_GOALS.map((g) => g.label);

export const WEEK_PLAN_NOTE = 'Ranked by gross profit impact, the largest first.';

// the plan alone says more is there, and with no count, which stays off every whole-book list
export const WEEK_PLAN_MORE = 'Say more for the next few.';

export const PLAN_GOAL_QUESTION = "What's your goal this week?";

// with no goal given the plan reads the revenue whispers, as the distributor asked
export const PLAN_DEFAULT_GOAL: PlanGoal = 'Revenue';

function words(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function planGoalIn(text: string): PlanGoal | null {
  const said = words(text);
  return PLAN_GOALS.find((g) => g.said.test(said))?.goal ?? null;
}

export function planGoalAim(goal: string | null | undefined): string {
  return PLAN_GOALS.find((g) => g.goal === goal)?.aim ?? 'increase revenue';
}

export function isPlanGoal(value: string | null | undefined): value is PlanGoal {
  return PLAN_GOALS.some((g) => g.goal === value);
}

// a call plan is about one account, so only a plan for a stretch of time is the whole book's
const PLAN =
  /\b(?:plan|game\s*plan|priorit\w*|focus)\b[^.?!]*\b(?:week|today)\b|\bweekly\s+plan\b|\bplan\s+(?:my|the|this)\s+week\b|\bwhat\s+should\s+i\s+(?:focus|work)\s+on\b|\b(?:one|main|single|first|biggest)\s+thing\s+(?:i\s+should|should\s+i|to|i\s+(?:need|have)\s+to)\s+(?:do|tackle)\b[^.?!]*\b(?:today|week)\b|\bwhat\s+should\s+i\s+(?:do|tackle)\s+(?:first\s+)?(?:today|this\s+week)\b/i;
const CALL_PLAN = /\bcall\s+plan\b|\bplan\s+(?:for\s+)?(?:a|the|my)\s+(?:call|visit|meeting)\b/i;
// there is no calendar to read, so what the rep has planned is offered as the plan from their accounts
const HAVE_PLANNED =
  /\bwhat\s+(?:do\s+i\s+have|have\s+i(?:\s+got)?|is|'?s)\s*(?:planned|scheduled|lined\s+up|on)\s+(?:for\s+)?(?:this|the|my)\s+week\b/i;

export function asksWhatIsPlanned(text: string): boolean {
  return HAVE_PLANNED.test(String(text ?? ''));
}

export const NO_CALENDAR_GOAL_QUESTION =
  "I can't see your calendar, but I can plan your week from your accounts. What's your goal this week?";

// "grow my business" is the whole book's plan with its goal said, where "grow their business" stays with the account
const GROW_MY_BUSINESS = /\bgrow\w*\s+(?:my|our)\s+bu\w{0,3}ness\b/i;

// who to call first is its own ranked list of accounts, so a week's priorities asked that way stay on it
export function asksForAPlan(text: string): boolean {
  const t = String(text ?? '');
  return (PLAN.test(t) || GROW_MY_BUSINESS.test(t) || HAVE_PLANNED.test(t)) && !CALL_PLAN.test(t) && !asksWhoToCallFirst(t);
}

const SKIPS =
  /\b(?:skip|you\s+(?:pick|choose|decide)|whatever|any|anything|don'?t\s+(?:know|care|mind)|no\s+preference|just\s+(?:give|show|go)|whole\s+book|across|all\s+(?:my\s+)?(?:accounts|customers)|up\s+to\s+you|surprise\s+me|doesn'?t\s+matter|no\s+goal|none)\b/;

// a short reply that declines to pick, where anything longer is read as a new question
export function skipsTheGoal(text: string): boolean {
  const said = words(text);
  return said.split(' ').length <= 6 && SKIPS.test(said);
}

export function isGoalLabel(text: string): boolean {
  const said = words(text);
  return PLAN_GOALS.some((g) => words(g.label) === said) || /^\s*[1-6]\s*$/.test(String(text ?? ''));
}

// a goal button tapped turns after it was offered still sends its label, which with an account in play is a question about that account
export function lateGoalLabel(text: string, accountInPlay: boolean): PlanGoal | null {
  if (accountInPlay) return null;
  const said = words(text);
  return PLAN_GOALS.find((g) => words(g.label) === said)?.goal ?? null;
}

const GOAL_WORDS: ReadonlyArray<[string, PlanGoal]> = [
  ['everything', 'everything'],
  ['revenue', 'Revenue'],
  ['operational', 'Operations'],
  ['operations', 'Operations'],
  ['pricing', 'Pricing'],
  ['margins', 'Pricing'],
  ['trends', 'Trending'],
  ['reverse', 'Trending'],
  ['issues', 'Monthly'],
  ['problems', 'Monthly'],
];

// a goal word typed a letter or two out, so "eveything" is everything, where a short word must match exactly or "price" would read "prince"
function goalNear(text: string): PlanGoal | null {
  for (const w of words(text).split(' ')) {
    if (w.length < 5) continue;
    const hit = GOAL_WORDS.find(([goal]) => editDistance(w, goal) <= (goal.length >= 8 ? 2 : 1));
    if (hit) return hit[1];
  }
  return null;
}

// the answer to the goal question, by its label, its number on the list, a goal in a few words or a skip, where a longer reply is a new question
export function planGoalReply(text: string): PlanGoal | null {
  const n = /^\s*([1-6])\s*$/.exec(String(text ?? ''));
  if (n) return PLAN_GOALS[Number(n[1]) - 1].goal;
  if (words(text).split(' ').length > 8) return null;
  return planGoalIn(text) ?? (skipsTheGoal(text) ? PLAN_DEFAULT_GOAL : goalNear(text));
}

const SWITCH =
  /^(?:now|ok(?:ay)?|and|then|so|but)?\s*(?:what about|how about|now|instead|switch to|change to|try|show me|give me|look at|let'?s (?:look at|do|try|see)|go with|do)\b|\binstead\b|\brather\b/;

// with a plan for the week showing, a goal button or a goal in a few words switches it, as "now look at new issues" or "show me reverse trends instead"
export function switchesPlanGoal(text: string): PlanGoal | null {
  if (isGoalLabel(text) && !/^\s*[1-6]\s*$/.test(String(text ?? ''))) return planGoalReply(text);
  const said = words(text);
  if (said.split(' ').length > 8) return null;
  const goal = planGoalIn(text) ?? goalNear(text);
  return goal && (SWITCH.test(said) || said.split(' ').length <= 3) ? goal : null;
}
