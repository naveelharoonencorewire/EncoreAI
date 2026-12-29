// qualitative on purpose, the framework is explicit that a percentage would imply a precision nobody has
export const CONFIDENCE_LEVELS = ['high', 'medium', 'low'] as const;
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];

export const ANSWER_BASES = [
  'their own transaction data',
  'the approved analytics',
  'inference from the account profile',
  'published sources, named above',
] as const;
export type AnswerBasis = (typeof ANSWER_BASES)[number];

export const RESEARCH_BASIS: AnswerBasis = 'published sources, named above';

// the two grounding regimes are never blended, so an answer built on their own data and one built on research cannot share a basis line
export function isBlended(bases: readonly AnswerBasis[]): boolean {
  return bases.includes(RESEARCH_BASIS) && bases.some((b) => b === 'their own transaction data' || b === 'the approved analytics');
}

export interface AnswerFraming {
  // framing only, every figure in it also appears in the served facts
  whyItMatters: string | null;
  recommendedAction: string | null;
  confidence: ConfidenceLevel;
  basis: AnswerBasis[];
}

export function closingObservation(framing: AnswerFraming): string | null {
  return framing.recommendedAction;
}

export function spokenFraming(framing: AnswerFraming): string {
  const parts: string[] = [];
  if (framing.whyItMatters) parts.push(framing.whyItMatters);
  if (framing.recommendedAction) parts.push(framing.recommendedAction);
  return parts.join(' ');
}

export function framingLines(framing: AnswerFraming): string[] {
  const out: string[] = [];
  if (framing.whyItMatters) out.push(`**Why it matters:** ${framing.whyItMatters}`);
  if (framing.recommendedAction) out.push(`**What to do:** ${framing.recommendedAction}`);
  const level = framing.confidence.charAt(0).toUpperCase() + framing.confidence.slice(1);
  out.push(`**Confidence and source:** ${level}, based on ${joinBases(framing.basis)}.`);
  return out;
}

function joinBases(bases: readonly string[]): string {
  if (bases.length === 0) return 'no source recorded';
  if (bases.length === 1) return bases[0];
  return `${bases.slice(0, -1).join(', ')} and ${bases[bases.length - 1]}`;
}
