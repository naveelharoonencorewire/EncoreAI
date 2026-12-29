import { forMatching } from './conversation-state';
import { aKindOfProduct } from './industry';

export type QualifierChoice = 'account' | 'general';

const POINTS_BACK = /\b(?:they|them|their|theirs|they're|theyre|(?:this|that|the) (?:customer|account|company)|he|she|his|her)\b/i;

const ASKS_OR_SELLS =
  /\b(?:sell|selling|pitch|position|quote|questions? (?:to ask|on how)|how (?:do|can|should) i|tell me about|what is|what's|whats|explain|compare)\b/i;

const POINTS_AT_THE_PRODUCT = /\b(?:this|that|these|those) (?:product|products|item|items|line|unit|units|model|one)\b/i;

const NOT_THE_NAME = new Set(['inc', 'llc', 'the', 'and', 'company', 'corp', 'electric', 'electrical', 'supply', 'co']);

function namesTheAccount(words: string, account: string): boolean {
  const said = new Set(forMatching(words).split(' '));
  return forMatching(account)
    .split(' ')
    .some((w) => w.length > 2 && !NOT_THE_NAME.has(w) && said.has(w));
}

// a product or maker asked about with an account in play reads two fair ways, so the words that leave both open are the only ones asked about
export function leavesTheAccountOpen(words: string, account: string): boolean {
  const said = String(words ?? '');
  return ASKS_OR_SELLS.test(said) && !POINTS_BACK.test(said) && !namesTheAccount(said, account);
}

// "how do I sell this product" names nothing, so the product just looked up is what it means
export function pointsAtTheProductHeld(words: string): boolean {
  return POINTS_AT_THE_PRODUCT.test(String(words ?? ''));
}

// the question resumed after a pick writes the product in, so the trade and the group it falls in are asked about it by name
export function withTheProductNamed(words: string, product: string): string {
  return String(words ?? '').replace(POINTS_AT_THE_PRODUCT, `the ${product}`);
}

const LINE_NOUNS = /\b(?:products?|lines?|ranges?|systems?|solutions?|offerings?)\b/gi;
const A_LINE_NOUN = /^(?:products?|lines?|ranges?|systems?|solutions?|offerings?)$/;

// the reader names nothing for the trade, so the product line words a question ends on are the kind it asks about
function kindTheWordsEndOn(words: string): string | null {
  const said = String(words ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9&\s]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let end = said.length;
  while (end > 0 && A_LINE_NOUN.test(said[end - 1])) end -= 1;
  let start = end;
  while (start > 0 && aKindOfProduct(said[start - 1], said[start - 1])) start -= 1;
  return start < end ? said.slice(start, end).join(' ') : null;
}

// a kind of product read as the trade, "lighting control" or "drives", reads both ways too, where "the price of copper" is no product line
export function kindOfProductAsked(subject: string | null | undefined, words: string): string | null {
  const kind = String(subject ?? '')
    .replace(LINE_NOUNS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (kind && aKindOfProduct(kind, String(words ?? '').toLowerCase())) return kind;
  return kindTheWordsEndOn(words);
}

export function qualifierQuestion(product: string, account: string): string {
  return `Do you mean ${product} for ${account}, or in general?`;
}

export function qualifierOptions(account: string): string[] {
  return [`For ${account}`, 'In general'];
}

const GENERAL = /\b(?:general|generally|anyone|anybody|everyone|nobody|no one|broadly|overall|any (?:customer|account|one))\b/i;
const THE_ACCOUNT = /\b(?:them|they|their|(?:this|that|the|my) (?:account|customer|one))\b/i;
const NOT = /\b(?:not|no|don't|dont)\b/i;

// the words a pick is put in, so a reply holding any other word is a question of its own
const CHOOSING_WORDS = new Set(
  (
    'for to the a in just please them they their this that my one ones account customer general generally anyone anybody everyone ' +
    'nobody no not dont don t any broadly overall i mean meant it s selling sell about of option number choice first second'
  ).split(' '),
);

// a reply with a word of its own is a new question, which drops the question asked and is answered as itself
export function readQualifierChoice(text: string, account: string): QualifierChoice | null {
  const said = String(text ?? '').trim();
  const words = forMatching(said).split(' ').filter(Boolean);
  const ofTheAccount = new Set(forMatching(account).split(' '));
  if (words.length === 0 || words.some((w) => !CHOOSING_WORDS.has(w) && !ofTheAccount.has(w) && !/^[12]$|^one$|^two$/.test(w))) return null;
  const picked = /^(?:(?:the|option|number|choice)\s+)*(1|one|first|2|two|second)(?:\s+(?:one|please))?[.!?]*$/i
    .exec(said)?.[1]
    ?.toLowerCase();
  if (picked) return ['1', 'one', 'first'].includes(picked) ? 'account' : 'general';
  const general = GENERAL.test(said);
  const theAccount = namesTheAccount(said, account) || THE_ACCOUNT.test(said);
  if (theAccount && !general) return NOT.test(said) ? 'general' : 'account';
  if (general) return !theAccount || NOT.test(said) ? 'general' : null;
  return null;
}
