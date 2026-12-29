import { narrowerNote, withBasis, GROUP_SALES_PERIOD, RECOMMENDATION_BASIS, NO_BASIS_FOR_RECOMMENDATION } from '@nudge/shared';
import type { RecommendationBundle, GeneratedAnswer } from '@nudge/shared';
import { peerItemsSaid } from './speakable';

const MAKER_WORD = /\b(?:makers?|manufacturers?|brands?)\b/i;
const NEGATION = /\b(?:no|not|none|nothing)\b|n't\b/i;
const ASKS_ABOUT_MAKERS = /\b(?:makers?|manufacturers?|brands?|vendors?|suppliers?|who makes)\b/i;
const CODE = /\bitem\s+\d|\b\d{4,}\b|\b(?:item |sku |part )?codes?\b|\bskus?\b/i;
const MAKER_CLAUSE = /,?\s+(?:and|but)\s+([^.,;!?]*)(?=[.!?])/g;
const SENTENCE = /[^.!?\n]+[.!?]+["']?/g;

// a note that no maker is on record, told to leave out unless asked, is still written about half the time, so the server takes it out
function withoutMakerNotes(text: string): string {
  const said = (s: string): boolean => MAKER_WORD.test(s) && NEGATION.test(s) && !s.includes('Ask them');
  const clauses = text.replace(MAKER_CLAUSE, (whole: string, clause: string) => (said(clause) ? '' : whole));
  return clauses
    .replace(SENTENCE, (s) => (said(s) ? '' : s))
    .replace(/ {2,}/g, ' ')
    .replace(/ +\n/g, '\n')
    .trim();
}

// the customer never sees the distributor's item codes, so a question to them that carries one is replaced with one about the line
function withoutCodesInTheQuestion(text: string, line: string | null): string {
  return text.replace(/Ask them: "([^"]*)"/g, (whole, q: string) =>
    CODE.test(q)
      ? `Ask them: "${line ? `Which ${line} items would you add to your next order?` : 'What would you add to your next order with us?'}"`
      : whole,
  );
}

export function tidiedRecommendation(
  draft: { spoken: string; written: string },
  bundle: RecommendationBundle,
  question: string,
): { spoken: string; written: string } {
  const noMakers = (bundle.pool?.makers.length ?? 0) === 0 && bundle.makersTheyBuy.length === 0 && !ASKS_ABOUT_MAKERS.test(question);
  const tidy = (t: string): string => withoutCodesInTheQuestion(noMakers ? withoutMakerNotes(t) : t, bundle.line);
  return { spoken: tidy(draft.spoken), written: tidy(draft.written) };
}

// the line the recommendation landed on comes first, since leading with their biggest group answers a question about another one
function lineFirst(bundle: RecommendationBundle): { spoken: string; row: string } | null {
  const line = bundle.line;
  if (!line) return null;
  if (bundle.lineBought)
    return {
      spoken: `${line} is the line to grow with ${bundle.customer.name}: they've bought ${bundle.lineBought} in ${GROUP_SALES_PERIOD}.`,
      row: `- ${line}, the line to grow: ${bundle.lineBought} ${GROUP_SALES_PERIOD}`,
    };
  const none = bundle.gaps.includes(line);
  return {
    spoken: `${line} is the line to bring to ${bundle.customer.name}${none ? ', and they buy nothing in it yet' : ''}.`,
    row: `- ${line}, the line to bring${none ? ': they buy nothing in it yet' : ''}`,
  };
}

export function recommendationTemplateAnswer(bundle: RecommendationBundle): GeneratedAnswer {
  const name = bundle.customer.name;
  const lead = bundle.strengths[0];
  const note = narrowerNote(bundle);
  const first = lineFirst(bundle);
  const rows = [
    `## ${name}`,
    ...(first ? [first.row] : []),
    ...bundle.strengths.map(
      (s) => `- ${s.name}${s.thisYear ? ` ${s.thisYear} this year` : ''}${s.lastYear ? `, ${s.lastYear} last year` : ''}`,
    ),
    ...(bundle.gaps.length > 0 ? [`- Not buying: ${bundle.gaps.join(', ')}`] : []),
    ...(bundle.pool && bundle.pool.makers.length > 0
      ? [`- Who sells ${bundle.line}: ${bundle.pool.makers.map((m) => m.manufacturer).join(', ')}`]
      : []),
    ...(note ? ['', note.written] : []),
  ];
  const largest = lead ? `${lead.name} is the largest of what they buy${lead.thisYear ? `, at ${lead.thisYear} this year` : ''}.` : '';
  const spoken = first
    ? `${first.spoken}${lead && lead.name !== bundle.line ? ` ${largest}` : ''}`
    : lead
      ? `Here is what ${name} buys. ${lead.name} is the largest${lead.thisYear ? ` at ${lead.thisYear} this year` : ''}.${bundle.gaps.length > 0 ? ` They buy nothing in ${bundle.gaps[0]}.` : ''}`
      : NO_BASIS_FOR_RECOMMENDATION;
  return {
    spoken,
    written: withBasis(rows.join('\n'), RECOMMENDATION_BASIS),
    factualClaims: bundle.facts.map((f) => f.display),
    suggestedTalkingPoints: [],
    spokenItems: peerItemsSaid(bundle),
  };
}
