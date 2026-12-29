export const NUDGE_IDENTITY = 'Nudge, the data whisperer from IDEA';

// the owner introduction, answered on the typed path too, or it declines the question as chit-chat while the spoken path answers it
export const IDENTITY_ANSWER = [
  "Hi, I'm NUDGE, the Data Whisperer from IDEA.",
  "I'm your personal AI sales assistant, here to help you sell more, work smarter, and uncover opportunities you might otherwise miss.",
  "I analyze your customers' sales history, access quotations, target operational inefficiencies, and help identify opportunities to increase sales.",
  'But I go well beyond your internal data. I can research customers and prospects, provide detailed product and technical knowledge, identify market opportunities, and help you figure out exactly what to sell, who to approach, and what to say.',
  'My goal is simple: spend less time searching for answers, so you can spend more time selling. All you need to do is ask. A little NUDGE makes a big difference!',
].join('\n\n');

// the shapes the question takes, where "who are you" has to be the whole question since "what are you recommending" starts the same way
const WHO_YOU_ARE =
  /^\s*(who|what)\s+(are|r)\s+(you|u)(\s*,?\s*(exactly|then|anyway|again|really|actually))?\s*[?!.]*\s*$|^\s*(who|what)\s+(made|built|created|designed|developed|trained)\s+(you|u)\b|^\s*what\s+(are|r)\s+(you|u)\s+(built|running|based)\s+on\b|^\s*(are|r)\s+(you|u)\s+(an?\s+)?(ai|bot|chatbot|chatgpt|gpt|robot|human|person)\b|^\s*(what'?s|what\s+is)\s+your\s+name\b|\bintroduce\s+(yourself|urself)\b|\btell\s+me\s+((a\s+)?(bit|little)\s+(more\s+)?)?about\s+(yourself|urself)\b/i;

const ABOUT_THEIR_BOOK = /\b(account|accounts|customer|customers|assigned|book|territory)\b/i;

export function asksWhoYouAre(text: string): boolean {
  return WHO_YOU_ARE.test(text) && !ABOUT_THEIR_BOOK.test(text);
}

export const OUTSIDE_SCOPE =
  "That's outside what I can look up. I answer questions about your accounts and your whole book from your Data Whispers figures, about products and the makers behind them, and about selling into the trade.";

export const SIGN_OFF = 'Right you are. Ask me any time you need a read on an account.';

// after "stop" or "that's all" only closing words may follow, since a rep cutting in says "stop, can you tell me" and means the question
const CLOSING_WORD = String.raw`(?:nudge|mode|now|please|thanks|thank|you|it|it'?s|that|that'?s|there|here|talking|listening|the|session|conversation|chat|voice|for|today|day|then|ok(?:ay)?|cheers|bye|goodbye|all|everything|done|i|i'?m|we|we'?re|are|this|so|right|good|great|cool|nice|perfect|very|much|mate)`;
const CLOSING_TAIL = String.raw`(?:[\s,.!]+${CLOSING_WORD}\b)*[\s,.!]*$`;
const STOPPING = new RegExp(
  String.raw`^\s*(ok(ay)?[,.]?\s*)?(exit|stop|quit|leave|end)\b${CLOSING_TAIL}|^\s*(that('?s| is)?\s+(all|it|everything)|we('?re| are)\s+done|i'?m done|all done|nothing else|that will do)\b${CLOSING_TAIL}|^\s*((very\s+)?(cool|great|nice|good|perfect|thanks|thank you|cheers)[,.!]*\s*)*(i'?ll let you know|talk (to you )?(later|soon)|speak (to you )?(later|soon)|catch you later)\b[\s\w,.'!]*$`,
  'i',
);

const LETS_YOU_KNOW = /\b(i'?ll let you know|talk (to you )?(later|soon)|speak (to you )?(later|soon)|catch you later)\b/i;

export function asksToStop(text: string): boolean {
  const t = text.trim();
  return STOPPING.test(t) && !(LETS_YOU_KNOW.test(t) && ABOUT_THE_WORK.test(t));
}

export const GREETING = 'Hi there! Welcome to Nudge. Choose a suggested question to get started, or ask me about your accounts.';

const STARTING =
  /^\s*(ok(ay)?|right|all right|alright|hi|hello|hey)?[,.]?\s*(let'?s\s+)?(go on to|go into|get (started|going)|start|begin|kick off)?\s*(nudge\s*mode|mode|nudge)?[\s,.'!]*$/i;

export function asksToStart(text: string): boolean {
  const t = text.trim();
  if (t.length === 0) return false;
  return saysHello(t) || (STARTING.test(t) && /\b(nudge|mode|start|begin|go|get|hello|hi|hey)\b/i.test(t));
}

// a whole turn that only says hello, with or without the name, since "hello nudge, what is data whispers" is a question
const HELLO_WORD = String.raw`hi+|hello|hey|hiya|good(?:\s+(?:morning|evening|day)|\s*afterno{2,}n)`;
const HELLO_NAME = '(?:nudge|nudg|nudgy|udge)';
const SAYS_HELLO = new RegExp(
  String.raw`^\s*(?:(?:${HELLO_WORD}|howdy)(?:\s+(?:there|again|all))?[,.!]*\s*${HELLO_NAME}?|${HELLO_NAME}[,.!]*\s*(?:${HELLO_WORD}))[\s,.!]*$`,
  'i',
);

export function saysHello(text: string): boolean {
  return SAYS_HELLO.test(text);
}

// polite enough and no more, then straight back to the work
export const PLEASANTRY = "I'm fine, thanks. How can I help?";
export const GLAD_TO_HEAR = "That's great. How can I help?";
export const THANKED = "You're welcome. Anything else I can help with?";
export const SORRY_TO_HEAR = 'Sorry to hear that. How can I help?';

// only a whole turn that is nothing but a pleasantry, since the same words about an account are the commonest question
const HOW_ARE_YOU =
  /^\s*(hi|hello|hey)?[,.]?\s*(nudge[,.]?\s*)?(how|hows|how'?s)\s+(the\s+(heck|hell)\s+)?(are\s+)?(you|u|it|things|everything|you\s+doing|it\s+going|things\s+going)\b[\s\w,'!?.]*$|^\s*(are\s+)?(you|u)\s+(doing\s+)?(ok|okay|alright|all\s+right|good|well)\b[\s\w,'!?.]*$|^\s*how\s+do\s+you\s+do\b[\s\w,'!?.]*$|^\s*(hi|hello|hey)?[,.]?\s*(nudge[,.]?\s*)?(how|hows|how'?s|how\s+is|how\s+was|how\s+has)\s+(your|ur)\s+(day|morning|afternoon|evening|week|weekend|night)\b[\s\w,'!?.]*$|^\s*(having|had)\s+a\s+(good|nice|great)\s+(day|morning|week|weekend)\b[\s\w,'!?.]*$/i;

const ABOUT_THE_WORK =
  /\b(account|accounts|customer|customers|order|orders|sales|margin|they|their|them|my|our|group|groups|item|items)\b/i;

export function asksHowYouAre(text: string): boolean {
  const t = text.trim();
  if (t.length === 0) return false;
  return HOW_ARE_YOU.test(t) && !ABOUT_THE_WORK.test(t);
}

// every word of the turn has to be one of these, so "I'm fine with those numbers" or "I'm after lighting" is never taken for small talk
const SMALL_TALK_WORDS = new Set(
  (
    "i i'm im am my day morning afternoon evening week weekend night today so far is was has have i've been it it's its " +
    'doing feeling going very really pretty quite all not too a bit good great fine well ok okay alright right grand brilliant ' +
    'excellent fantastic wonderful amazing lovely superb nice bad awful terrible rough rubbish horrible stressed busy tired ' +
    'tough hard long hectic quiet could be better cant complain thanks thank you cheers and how about yourself yours u oh ' +
    'yeah yes ah honestly nudge thx ta'
  ).split(' '),
);

// the rep's own words about themselves, so a bare "great, thanks" for an answer is left alone
const SAYS_HOW_THEY_ARE =
  /^\s*((oh|yeah|yes|well|ah|honestly)[,.!]?\s+)*(i'?m|im|i\s+am|i'?ve\s+been|i\s+have\s+been|my\s+(day|morning|afternoon|evening|week|weekend|night)|it'?s\s+been|it\s+has\s+been|been|doing|feeling|(very|really|pretty|quite)\s+(good|well|great|fine)|not\s+(too\s+|so\s+)?bad)\b/i;
const ASKS_BACK = /\b(and\s+|how\s+about\s+|what\s+about\s+)?(you|yourself|yours|u)\s*[?!.]*\s*$/i;

const GOING_BADLY =
  /\b(not\s+(so\s+|too\s+|very\s+)?(great|good|well|brilliant|fine)|bad|awful|terrible|rough|rubbish|horrible|stressed|could\s+be\s+better|tough|hard)\b/i;
const NOT_BAD = /\bnot\s+(too\s+|so\s+)?bad\b/i;
const GOING_WELL =
  /\b(good|great|fine|well|ok|okay|alright|all\s+right|grand|brilliant|excellent|fantastic|wonderful|amazing|lovely|superb|nice|can'?t\s+complain|not\s+(too\s+|so\s+)?bad)\b/i;

export type HowTheyAre = 'well' | 'badly' | 'neither';

// a short whole turn in which the rep says how they are, usually after being asked back
export function saysHowTheyAre(text: string): HowTheyAre | null {
  const t = text.trim();
  const words = t
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/can't/g, 'cant')
    .split(/[^a-z']+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > 14 || !words.every((w) => SMALL_TALK_WORDS.has(w))) return null;
  const asksBack = ASKS_BACK.test(t);
  if (!SAYS_HOW_THEY_ARE.test(t) && !(asksBack && GOING_WELL.test(t))) return null;
  if (GOING_BADLY.test(t.replace(NOT_BAD, ''))) return 'badly';
  if (GOING_WELL.test(t)) return 'well';
  return /\b(busy|long|hectic|quiet|tired)\b/i.test(t) ? 'neither' : null;
}

// every word a thank you, so "yes thanks" and "no thanks" stay answers to the question they follow
const THANKS_WORDS = new Set(
  'thanks thank you thx ta cheers much many a lot lots so very appreciated appreciate it that great perfect cool nice brilliant lovely ok okay'.split(
    ' ',
  ),
);
const SAYS_THANKS = /\b(?:thanks|thank|thx|ta|cheers|appreciated?)\b/i;

export function saysThanks(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .split(/[^a-z']+/)
    .filter(Boolean);
  return words.length > 0 && words.length <= 6 && words.every((w) => THANKS_WORDS.has(w)) && SAYS_THANKS.test(text);
}

// asked back, "good thanks, you?" gets the pleasantry, since that is what the rep asked
export function pleasantryFor(text: string): string | null {
  if (saysThanks(text)) return THANKED;
  const how = saysHowTheyAre(text);
  if (!how) return asksHowYouAre(text) ? PLEASANTRY : null;
  if (how === 'badly') return SORRY_TO_HEAR;
  if (ASKS_BACK.test(text.trim())) return PLEASANTRY;
  return how === 'well' ? GLAD_TO_HEAR : 'How can I help?';
}
