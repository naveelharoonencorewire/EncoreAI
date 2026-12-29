import { ABOUT_ANSWERS, ABOUT_FALLBACK } from './about-answers';
import type { AboutEntry } from './about-answers';
import { pointsAtAnAccount } from './research';

// the product FAQ is served as written, and a model only picks which entry, never writes one

const ABOUT_THE_PRODUCT =
  /\b(?:data\s*whispers?|nudge|whispers?|chat\s*gpt|ai|hallucinat\w*|erp|crm|soc\s*2|encrypt\w*|secure|security|privacy|our data|my data|pilot|implement\w*|on[\s-]?prem\w*|roi|training|replace)\b/i;

export function mightBeAboutTheProduct(text: string): boolean {
  const t = String(text ?? '');
  return ABOUT_THE_PRODUCT.test(t) && !pointsAtAnAccount(t) && !asksForWhispersOn(t);
}

const WHISPERS_ON =
  /\bwhispers?\s+(?:(?:briefings?|brief|summary|report|update|insights?|revenue|sales|operations?|pricing|quotes?|quotation|inventory|monthly|trends?)\s+)?(?:on|for|about|from)\s+(?!(?:my|our|the) (?:data|figures|platform)\b)\S/i;

// whispers on a company asks for that account's whispers, never what the platform is
export function asksForWhispersOn(text: string): boolean {
  return WHISPERS_ON.test(String(text ?? ''));
}

const A_WHISPER_KIND =
  /\b(?:revenue|sales|opportunit\w*|operations?|operational|costs?|pricing|prices?|margins?|trend\w*|monthly|month|inventory|stock|quotes?|briefing|brief|all|every|top|largest|biggest)\b/i;

// whispers asked for with no kind named, so the rep is asked which, as the week plan asks the goal
export function asksForWhispersOfNoKind(text: string): boolean {
  const t = String(text ?? '');
  return asksForWhispersOn(t) && !A_WHISPER_KIND.test(t.replace(/\bdata\s*whispers?\b/gi, ' '));
}

const NAMES_THE_PLATFORM = /\bdata\s*whispers?\b/i;

export function aboutFallbackFor(text: string): string | null {
  return NAMES_THE_PLATFORM.test(String(text ?? '')) ? ABOUT_FALLBACK : null;
}

export const ABOUT_GREETING = Symbol('standalone greeting');
export type AboutPick = AboutEntry | typeof ABOUT_GREETING;

export const ABOUT_PICK_BRIEF = [
  'A sales rep has asked Nudge, the assistant inside Data Whispers, a question.',
  'If the whole message is a social greeting addressed to the assistant, including casual slang, typos, and nicknames, return {"id":"greeting"}. Addressing Nudge is not asking who Nudge is. For example, "what\'s good Nudge" is a greeting. If the message also asks a question or makes a request, ignore the greeting and judge what it asks for.',
  'Decide whether it asks about Data Whispers or Nudge themselves: what they are, what they do, how they work, their data, security, pricing, implementation or training.',
  "A question about the rep's own accounts, customers, sales, whispers on an account, products or the trade is never one of these.",
  'If it is, choose the numbered question below that asks the same thing. Return strict JSON: {"id": <number>}, or {"id": null} when none asks the same thing.',
  '',
  ...ABOUT_ANSWERS.map((e) => `${e.id}. ${e.question}`),
].join('\n');

export function aboutPickFrom(content: string): AboutPick | null {
  try {
    const parsed = JSON.parse(String(content ?? '')) as { id?: unknown };
    if (parsed.id === 'greeting') return ABOUT_GREETING;
    return typeof parsed.id === 'number' ? (ABOUT_ANSWERS.find((e) => e.id === parsed.id) ?? null) : null;
  } catch {
    return null;
  }
}
