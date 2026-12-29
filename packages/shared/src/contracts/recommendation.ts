import type { CustomerRef } from './whisper';
import type { ManufacturerPool, ManufacturerShare } from './manufacturer-pool';
import { MANUFACTURER_BY_PREFIX } from './manufacturer-prefixes';

export const RECOMMENDATION_BASIS = 'A recommendation from their own figures';

export type LineStanding = 'bought' | 'stopped' | 'none';

// a line bought already has its own sentence, and a line with nothing on record must never be pitched as one to win back or buy more of
export function lineStandingLines(bundle: Pick<RecommendationBundle, 'line' | 'lineStanding' | 'lineStoppedFrom'>): string[] {
  if (!bundle.line) return [];
  if (bundle.lineStanding === 'stopped' && bundle.lineStoppedFrom)
    return [
      `They bought ${bundle.line} last year, ${bundle.lineStoppedFrom}, and none of it this year. Say so, and present it as a line to win back.`,
    ];
  if (bundle.lineStanding === 'none')
    return [
      `Their figures record no ${bundle.line} bought in the last two years. Present it as a line to add with them, and never as one to win back, grow or buy more of.`,
    ];
  return [];
}

// the two year figures served so the model can say a direction without computing a rate
export interface RecommendedGroup {
  name: string;
  thisYear: string | null;
  lastYear: string | null;
}

export interface PeerItem {
  code: string;
  // null where their data holds the code alone, which is the usual case
  description: string | null;
  accounts: number;
  theyBuy: boolean;
}

export function peerItemLines(bundle: RecommendationBundle): string[] {
  const items = bundle.peerItems ?? [];
  // with none listed, "every item listed is one they already buy" holds of nothing and was said anyway
  if (!bundle.line || items.length === 0)
    return ['Items similar accounts buy: none listed, so say nothing about what similar accounts buy'];
  const kind = bundle.customer.customerType ? `${bundle.customer.customerType} accounts` : 'accounts of their type';
  const lines = [
    `Items in ${bundle.line} most bought by other ${kind}, by their item code. When the rep asks which products to sell, name up to three of these by code with how many such accounts buy each, as products to look at:`,
    ...items.map(
      (i) =>
        `- item ${i.code}${i.description ? ` (${i.description})` : ''}: bought by ${i.accounts} other ${kind}${i.theyBuy ? ', and this account already buys it' : ''}`,
    ),
  ];
  if (bundle.narrowerThanLine && !items.some((i) => i.description)) {
    lines.push(
      `Their item data carries codes and no descriptions, so nothing here says which ${bundle.line} items are ${bundle.narrowerThanLine}. Say that plainly in one sentence, keep the answer on ${bundle.line}, and never move it to another product group.`,
    );
  }
  return lines;
}

export interface RecommendationBundle {
  customer: CustomerRef;
  asOf: string;
  line: string | null;
  application: string | null;
  pool: ManufacturerPool | null;
  strengths: RecommendedGroup[];
  gaps: string[];
  // the rep's words where they name less than the whole line, since "lighting control" is not the industrial makers of all of Control
  narrowerThanLine?: string | null;
  // what they already spend on the line above, since a line chosen for a place must not be pitched as missing to an account already buying it
  lineBought: string | null;
  // where the line stands for the account, since one they never bought must not be pitched as a line to win back
  lineStanding?: LineStanding | null;
  // last year's spend on a line they have bought none of this year
  lineStoppedFrom?: string | null;
  makersTheyBuy: ManufacturerShare[];
  whispers: string[];
  peerItems?: PeerItem[];
  // every figure the model may repeat, as label and display, which is also the validator's allow list
  facts: { value: number | null; display: string }[];
  partial: boolean;
}

// the makers told apart before the model sees them, since otherwise the model calls makers on the rep's book already in the account
export function makerLines(bundle: RecommendationBundle): string[] {
  const theirs = new Set(bundle.makersTheyBuy.map((m) => m.manufacturer.toLowerCase()));
  const where = bundle.pool?.source === 'book' ? "on the rep's book, to other accounts" : 'across the distributor, to other accounts';
  const selling = bundle.pool?.makers.map((m) => m.manufacturer) ?? [];
  const known = selling.filter((m) => theirs.has(m.toLowerCase()));
  const strangers = selling.filter((m) => !theirs.has(m.toLowerCase()));
  const out: string[] = [];
  if (bundle.line && selling.length === 0) out.push(`Makers who sell ${bundle.line}: none shown in the data, so do not name one`);
  if (bundle.line && known.length > 0)
    out.push(
      `Makers who sell ${bundle.line} ${where}, and that this account buys something from: ${known.join(', ')}. The data does not show whether what they buy from them is ${bundle.line}.`,
    );
  if (bundle.line && strangers.length > 0)
    out.push(
      `Makers who sell ${bundle.line} ${where}, and that this account buys NOTHING from: ${strangers.join(', ')}. These are new to this account: never say they are in the door, in the account or already supplying them.`,
    );
  if (bundle.makersTheyBuy.length > 0)
    out.push(`Makers this account buys from, in any line: ${bundle.makersTheyBuy.map((m) => m.manufacturer).join(', ')}`);
  // an empty list said nothing, and the brief's "makers already in the door" was answered with makers no record shows
  else out.push('Makers this account buys from: none recorded, so never say a maker is in the door or already supplying them');
  return out;
}

// said by the server, since the makers that follow it come from the trade and must never read as found in their figures
export function makersNotInTheirData(line: string): string {
  return `Their data doesn't record who makes the ${line} items, so the makers named here come from the trade rather than their figures.`;
}

// no account name goes in, since this regime cites nothing and must never make a claim about a named company
export function makersQuestionFor(subject: string, customerType: string | null): string {
  return `Which makers are known in the trade for ${subject}${customerType ? `, and which suit a ${customerType}` : ''}? Name a few, with what each is known for.`;
}

// written by the server, since told to say it the model softens it to which maker sells which part of the group
export function narrowerNote(bundle: RecommendationBundle): { written: string; spoken: string } | null {
  if (!bundle.line || !bundle.narrowerThanLine) return null;
  const line = bundle.line;
  const asked = bundle.narrowerThanLine;
  return {
    // makers only where some were served, or the note names something the answer never showed
    written: `Their data files ${asked} under ${line} together with everything else in that group, so the ${line} figures${(bundle.pool?.makers.length ?? 0) > 0 ? ' and makers' : ''} here are for all of ${line}, not ${asked} alone.`,
    spoken: `The ${line} figures cover more than ${asked}.`,
  };
}

export interface RecommendationDraft {
  spoken: string;
  written: string;
}

const MISSING_LINES =
  /\bmissing\b|\bwhite[\s-]?space\b|\bnot (?:buying|bought|carrying|purchasing)\b|\b(?:don't|doesn't|do not|does not|aren't|isn't|never)\s+(?:\w+\s+)?(?:buy|carry|purchase)|\bbuys? nothing\b|\bbuying nothing\b|\bgaps?\b|\b(?:buy|carry|purchase)\b[^.?]*\b(?:don't|doesn't|do not|does not)\s*[?.]?\s*$/i;

export function asksForMissingLines(text: string): boolean {
  return MISSING_LINES.test(String(text ?? ''));
}

const WHAT_TO_SELL =
  /\b(?:could|can|should|might)\s+(?:i|we)\s+(?:sell|offer|pitch|bring)\b|\bwhat\s+else\b[^?]*\b(?:sell|offer|pitch)\b|\bcross[\s-]?sell\b|\bupsell\b/i;

// "what could I sell them" asks for something new, so the line they already buy most is not the answer to lead with
export function asksWhatElseToSell(text: string): boolean {
  return WHAT_TO_SELL.test(String(text ?? '')) || asksForMissingLines(text);
}

export const SELL_SOMETHING_NEW =
  'The rep asked what they could sell this account. Lead with a line they do not buy, the first of those listed, or with an opportunity their own analytics name below. A line they already buy heavily may follow as a supporting point, never as the lead.';

const RULED_OUT_PRICE = /\bnot (?:about )?(?:the )?(?:price|prices|pricing)\b/gi;
const PRICE_WORDS = /\b(?:price|prices|priced|pricing|margins?|discounts?|markup|cheap|expensive|overcharg\w*|undercharg\w*)\b/i;

export function asksForMissingLinesNotPrice(text: string): boolean {
  const t = String(text ?? '');
  return asksForMissingLines(t) && !PRICE_WORDS.test(t.replace(RULED_OUT_PRICE, ''));
}

export const RECOMMENDATION_BRIEF = [
  'You are a sharp sales colleague advising a distributor rep on ONE account, from the figures supplied and nothing else.',
  'Name the account at least once in both spoken and written, spelled exactly as it is given below, since an answer that names nobody is rejected and the figures are served on their own instead.',
  'Recommend one thing to lead with, or at most three, and give the reason from the figures: what they already buy heavily, what is growing or slipping, what they do not buy at all, and which makers are already in the door.',
  'Where an environment is named below, lead with the line given beside it and say plainly why that line belongs in that kind of place, then let the figures carry the rest. Never claim a figure for the environment itself, since none is held, and never narrate that a line was selected or supplied to you.',
  'Name a manufacturer ONLY if it appears in the makers supplied. If none is supplied, name none and leave makers out of the answer, unless the rep asked which makers or brands to lead with, when you say their records do not show which makers supply that line.',
  'Repeat a figure exactly as supplied or leave it out. Never compute a percentage, a total or a difference, and never give a cost, a payback, a saving, a rebate or a tax figure, since there is no data behind any of those.',
  'Any line you call up, down, growing, slipping or flat carries its figures as supplied in written, this year and last; a line not worth its figures is left out rather than given a direction alone.',
  'Where a figure the advice would need is not supplied, leave that point out rather than filling the gap. Never comment on the data, the basis, the figures supplied or what you were given: the rep reads the advice, not how it was made.',
  'When a line is asked about, the first sentence leads with that line. Another line may come in after it as a supporting point, never as the line to lead with.',
  'Never pitch an item this account already buys as one to add. Where every item listed is one they already buy, say they already buy what similar accounts buy most in that line, and make the pitch about buying more of it.',
  "An item code is the distributor's own reference, which the customer does not use: in written give it as the word item and the code beside its product group, and never put a code inside the Ask them question, which names the product group instead.",
  'Groups they do not buy are given largest opportunity first: keep that order whenever you name more than one.',
  'Shape: the recommendation, the reason, the selling angle for the customer, then one caveat if there is a real one. Two short paragraphs at most, no headings, no bullet lists.',
  'Finish with one question the rep could ask the customer to move it forward, opening with "Ask them:" and in quotes, since a bare question at the end reads as one put to the rep.',
  'Return strict JSON: { "spoken": string, "written": string }. Spoken is for a driver: three or four sentences, the recommendation and the reason, no list of makers longer than two. Written is for a screen and may carry the rest.',
].join('\n');

const WATCHED_BRANDS = [
  'Lutron',
  'Leviton',
  'Acuity',
  'Wattstopper',
  'Legrand',
  'Schneider',
  'Eaton',
  'ABB',
  'Siemens',
  'Rockwell',
  'Allen-Bradley',
  'Brady',
  'Mersen',
  'Corning',
  'Rittal',
  'Stelpro',
  'Liteline',
  'Littelfuse',
  '3M',
  'Dodge',
  'Milwaukee',
  'Hammond',
  'Lithonia',
  'Phoenix Contact',
  'Omron',
  'Honeywell',
  'Hubbell',
  'Panduit',
  'Belden',
  'Emerson',
  'Mitsubishi',
  'Keyence',
  'Banner',
  'IFM',
  'Turck',
];

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function brandsNamedOutsidePool(text: string, served: readonly string[]): string[] {
  const known = new Set<string>([...WATCHED_BRANDS, ...[...MANUFACTURER_BY_PREFIX.values()].map((m) => m.manufacturer)]);
  const allowed = new Set(served.map((s) => s.toLowerCase()));
  const out: string[] = [];
  for (const brand of known) {
    if (allowed.has(brand.toLowerCase())) continue;
    // a served maker like Eaton B-Line allows the word Eaton, since the model shortens a name it was handed
    if ([...allowed].some((a) => a.includes(brand.toLowerCase()))) continue;
    if (new RegExp(`\\b${escape(brand)}\\b`, 'i').test(text)) out.push(brand);
  }
  return out;
}

export const NO_BASIS_FOR_RECOMMENDATION =
  "I don't hold enough on this account to recommend anything I could stand behind. Ask me what they buy and I'll start from there.";

// a product their data files under none of their groups has no figures of theirs, so only the trade can answer how it sells to them
export function productNotPlaced(product: string, account: string): string {
  return `I can't match ${product} to any product group in the data for ${account}, so I've no figures of theirs for it.`;
}
