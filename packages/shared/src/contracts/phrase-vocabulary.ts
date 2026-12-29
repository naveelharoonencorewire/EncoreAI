export const APPROVED_PHRASES = [
  'Absolutely!',
  "That's interesting.",
  "That's a strong opportunity.",
  "I'd lead with...",
  "That's where I'd focus.",
  "You've already got momentum there.",
  "That's a natural cross-sell.",
  "There's a good story you can take to the customer.",
  "I'd look seriously at...",
  'That gives you a straightforward value proposition.',
] as const;

export const BANNED_PHRASES = [
  'According to the available dataset...',
  'The analysis indicates...',
  'Based upon the parameters provided...',
  'I cannot determine this with certainty...',
  'Would you like me to provide additional analysis?',
  'Here are five potential strategies...',
] as const;

export interface BannedPhraseRule {
  rule: string;
  quoted: string;
  pattern: RegExp;
}

// matched on the whole family of a phrase, since a model paraphrases a phrase it was told not to use
export const BANNED_PHRASE_RULES: readonly BannedPhraseRule[] = [
  {
    rule: 'dataset-attribution',
    quoted: BANNED_PHRASES[0],
    // the research path says "according to ABB", so the data words are required and a bare attribution is left alone
    pattern: /according to the (available )?(data ?set|data available|data provided|available data)/i,
  },
  {
    rule: 'analysis-indicates',
    quoted: BANNED_PHRASES[1],
    pattern: /\b(the|our|this|my) analysis (indicates|shows|suggests|reveals)/i,
  },
  {
    rule: 'parameters-provided',
    quoted: BANNED_PHRASES[2],
    pattern: /based (up)?on the (parameters|criteria|inputs) (provided|given|supplied|specified)/i,
  },
  {
    rule: 'cannot-determine-with-certainty',
    quoted: BANNED_PHRASES[3],
    pattern: /cannot determine [^.]{0,40}with (certainty|confidence)/i,
  },
  {
    rule: 'offers-further-analysis',
    quoted: BANNED_PHRASES[4],
    // offering the rest of a list is wanted and stays out of this, so an analysis word has to be there
    pattern: /would you like [^.?]{0,40}(further|additional|more|deeper|a deeper) (analysis|breakdown|analytics)/i,
  },
  {
    rule: 'numbered-strategies',
    quoted: BANNED_PHRASES[5],
    pattern:
      /here are (\d+|one|two|three|four|five|six|seven|eight|nine|ten|some|several|a few) (potential |possible )?(strategies|approaches|recommendations)/i,
  },
];

// reports and does not rewrite, because cutting a clause out of a finished sentence makes nonsense of the rest of it
export function bannedPhrasesIn(text: string): BannedPhraseRule[] {
  if (typeof text !== 'string') return [];
  return BANNED_PHRASE_RULES.filter((r) => r.pattern.test(text));
}

export const APPROVED_PHRASE_RULE =
  'Talk like this where it fits: ' +
  APPROVED_PHRASES.join(' ') +
  ' Draw on that vocabulary rather than working through it, vary it, and never put an encouraging one against a decline or a weak figure. Never open an answer with one: the first words are the finding.';

// told not to, the model still opens on one
const OPENING_PHRASE = /^(\s*)(?:absolutely|that's interesting)[!,.]?\s+/i;

export function withoutOpeningPhrase(text: string): string {
  return String(text ?? '')
    .split('\n')
    .map((line) => {
      const m = OPENING_PHRASE.exec(line);
      if (!m) return line;
      const rest = line.slice(m[0].length);
      return `${m[1]}${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
    })
    .join('\n');
}

export const BANNED_PHRASE_RULE =
  'Never say any of these, or anything shaped like them: ' +
  BANNED_PHRASES.join(' ') +
  ' They are the sound of an analytics report, and this is a sales conversation.';
