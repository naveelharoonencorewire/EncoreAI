import { spokenAccountNameKey } from '@nudge/shared';

// item words as said or as recognition wrote them are read against the codes this account buys, so a near miss lands only on its own items

// said around an item and never part of its code
const FILLER = new Set(
  (
    'number no num awg gauge ga wire wires cable of the a an in on all colors colours color colour combined across ' +
    'item items code codes sku skus product products and its it that this same one ones um uh uhm er erm ah hmm'
  ).split(' '),
);

// a colour is matched to a code's ending only when one of these endings is a code they buy
const COLOURS: Record<string, string[]> = {
  white: ['WHT', 'WH'],
  green: ['GRN', 'GR'],
  black: ['BLK', 'BK'],
  red: ['RED', 'RD'],
  blue: ['BLU', 'BL'],
  yellow: ['YEL', 'YL'],
  orange: ['ORN', 'ORG', 'OR'],
  brown: ['BRN', 'BR'],
  gray: ['GRY', 'GY'],
  grey: ['GRY', 'GY'],
  purple: ['PUR', 'PRP'],
  pink: ['PNK', 'PK'],
};

const COLOUR_ONE = new RegExp(`\\b(${Object.keys(COLOURS).join('|')})\\s+ones?\\b`, 'gi');

// a gauge unit run into the next word ("AWGTHHN") or spelled out ("a w g t h n n"), which would otherwise join the letters after it
const GLUED_UNIT = /\b(?:awg|gauge)(?=[a-z]{2})|\ba[\s.]+w[\s.]+g\b/gi;

// edit distance; with swaps a transposed pair counts once ("GNR" for "GRN"), which is only allowed inside a list already narrowed
export function editDistance(a: string, b: string, swaps = false): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (swaps && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// lower-case tokens with sizes as digits, filler dropped, and letters spoken one at a time joined back up ("t h h n" and "t hhn" are "thhn")
export function itemTokens(words: string): string[] {
  // a sound GPT Live marks in brackets ("[lip smack]") is no word of the item
  const spaced = words
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/#/g, ' ')
    .replace(COLOUR_ONE, '$1')
    .replace(GLUED_UNIT, ' ');
  // the key turns "twelve" into 12, and needs a leading word since a bare number is never made a name
  const key = (spokenAccountNameKey(`x ${spaced}`) ?? `x ${spaced}`).toLowerCase().slice(2);
  const out: string[] = [];
  // the letters spelled one at a time so far in the last token; a word joins one spelled letter ("t hhn") but never a longer run ("t h h n green")
  let spelled = 0;
  let digitRun = false;
  for (const t of key.split(/[^a-z0-9]+/).filter((w) => w && !FILLER.has(w))) {
    const alpha = /^[a-z]+$/.test(t);
    const digit = /^\d$/.test(t);
    if (alpha && spelled > 0 && (t.length === 1 || spelled === 1)) {
      out[out.length - 1] += t;
      spelled = t.length === 1 ? spelled + 1 : 0;
    } else if (digit && digitRun) {
      // digits said one at a time ("one two") are one number
      out[out.length - 1] += t;
    } else {
      out.push(t);
      spelled = alpha && t.length === 1 ? 1 : 0;
    }
    digitRun = digit || (digitRun && /^\d+$/.test(t));
  }
  return out;
}

const lettersOf = (code: string): string => /^[A-Z]*/.exec(code)?.[0] ?? '';

// codes starting with the stem, or else whose leading letters are one letter off it and whose size follows it exactly, so THNN12 finds THHN12 and never THHN10
function family(stem: string, codes: readonly string[]): { ask: string; codes: string[] } | null {
  const started = codes.filter((c) => c.startsWith(stem));
  if (started.length > 0) return { ask: stem, codes: started };
  const letters = lettersOf(stem);
  const rest = stem.slice(letters.length);
  const near = codes.filter((c) => {
    const own = lettersOf(c);
    if (!c.slice(own.length).startsWith(rest)) return false;
    return (letters.length >= 2 && own.startsWith(letters)) || (letters.length >= 3 && editDistance(letters, own) <= 1);
  });
  const stems = new Set(near.map((c) => lettersOf(c) + rest));
  if (stems.size !== 1) return null;
  const ask = [...stems][0];
  return { ask, codes: near };
}

// the one code, or the few, whose ending a word names: a colour, an ending said or spelled out, or one swapped or misheard letter off it
export function codesEndingIn(codes: readonly string[], tokens: readonly string[]): string[] {
  const words = tokens.filter((t) => /^[a-z]+$/.test(t));
  const ending = (abbrs: string[]): string[] => codes.filter((c) => abbrs.some((a) => c.endsWith(a) && /\d/.test(c.slice(0, -a.length))));
  for (const w of words) {
    const named = COLOURS[w];
    if (named) {
      // the first ending this account uses, so "GRN" is never passed over for a shorter "GR"
      for (const a of named) {
        const hit = ending([a]);
        if (hit.length > 0) return hit;
      }
    }
    if (w.length < 2) continue;
    const hit = ending([w.toUpperCase()]);
    if (hit.length > 0) return hit;
    // letters spelled straight through the size ("T H H N G R N") are the code's own letters and its ending run together
    const through = codes.filter((c) => {
      const end = /[A-Z]+$/.exec(c)?.[0] ?? '';
      return end !== lettersOf(c) && w.toUpperCase() === lettersOf(c) + end;
    });
    if (through.length > 0) return through;
  }
  // a misheard ending only inside one narrowed family, and only for a word with no vowel as code endings are, so "led" said in passing is never RED
  for (const w of words) {
    if (w.length < 3 || /[aeiouy]/.test(w)) continue;
    const hit = codes.filter((c) => {
      const end = /[A-Z]+$/.exec(c)?.[0] ?? '';
      return end.length >= 3 && end !== lettersOf(c) && editDistance(w.toUpperCase(), end, true) <= 1;
    });
    if (hit.length === 1) return hit;
  }
  return [];
}

export type ItemFromWords = { ask: string; codes: string[] } | { choose: string[] } | null;

// the most a rep is offered to pick from before being asked for more of the item instead
const MOST_TO_CHOOSE = 8;

// a code, a run of codes, or a few to choose from, read from item words against the codes this account buys
export function itemFromWords(words: string, codes: readonly string[]): ItemFromWords {
  const tokens = itemTokens(words);
  const mixed = tokens.find((t) => /[a-z]/.test(t) && /\d/.test(t));
  const alpha = tokens.filter((t) => /^[a-z]+$/.test(t));
  const size = tokens.find((t) => /^\d+$/.test(t)) ?? '';
  const upper = codes.map((c) => c.toUpperCase());
  // a code's letters heard as two words ("TH NN") are tried joined only when the first word alone starts none of their codes
  const heads = mixed
    ? [{ head: mixed, used: 0 }]
    : [1, 2].filter((n) => alpha.length >= n).map((n) => ({ head: alpha.slice(0, n).join('') + size, used: n }));
  for (const { head, used } of heads) {
    const found = family(head.toUpperCase(), upper);
    if (!found) continue;
    const rest = alpha.slice(used);
    const narrowed = rest.length > 0 && found.codes.length > 1 ? codesEndingIn(found.codes, rest) : [];
    if (narrowed.length === 1) return { ask: narrowed[0], codes: narrowed };
    if (narrowed.length > 1) return narrowed.length <= MOST_TO_CHOOSE ? { choose: narrowed } : found;
    return found.codes.length === 1 ? { ask: found.codes[0], codes: found.codes } : found;
  }
  return null;
}
