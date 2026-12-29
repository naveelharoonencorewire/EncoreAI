// dropped from both sides because recognition drops them and reps do not say them
const NOISE = new Set(['inc', 'incorporated', 'llc', 'ltd', 'co', 'corp', 'corporation', 'company', 'the', 'and', 'of', 'a']);

function flatten(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordsOf(s: string): string[] {
  return flatten(s)
    .split(' ')
    .filter((w) => w.length > 0 && !NOISE.has(w));
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = row;
  }
  return prev[b.length];
}

function closeness(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 0;
  return 1 - editDistance(a, b) / longest;
}

// the weakest word in the match, since "Cooper Power Systems" scores high against HUBBELL POWER SYSTEMS on the two words that mean nothing on their own
export function weakestWord(heard: string, name: string): number {
  const said = wordsOf(heard);
  const real = wordsOf(name);
  if (said.length === 0 || real.length === 0) return 0;
  return Math.min(...said.map((word) => Math.max(...real.map((other) => closeness(word, other)))));
}

// high when a word was merged or split and stays low when a different company shares a word
export function squashedCloseness(heard: string, name: string): number {
  const said = wordsOf(heard);
  const real = wordsOf(name);
  if (said.length === 0 || real.length === 0) return 0;
  return closeness(said.join(''), real.join(''));
}

export function heardScore(heard: string, name: string): number {
  const said = wordsOf(heard);
  const real = wordsOf(name);
  if (said.length === 0 || real.length === 0) return 0;
  let total = 0;
  for (const word of said) {
    let best = 0;
    for (const other of real) best = Math.max(best, closeness(word, other));
    total += best;
  }
  const perWord = total / said.length;
  const squashed = closeness(said.join(''), real.join(''));
  return Math.max(perWord, squashed);
}

// below this it is a different name altogether, set where their own book stops matching things it should not
export const HEARD_MIN = 0.62;

// two accounts this close are not told apart by sound, so the rep is asked and nothing is guessed
export const HEARD_MARGIN = 0.08;

export interface HeardRanking<T> {
  best: T | null;
  tied: T[];
}

// set above the point where "Cooper" matches "Power", because putting a rep in the wrong account is worse than asking them one question
export const WORD_FLOOR = 0.55;

// a whole name this close was misheard, so it is still the same name
export const WHOLE_SURE = 0.85;

export function rankHeard<T>(heard: string, items: readonly T[], nameOf: (item: T) => string[]): HeardRanking<T> {
  const scored = items
    .map((item) => {
      const names = nameOf(item);
      return {
        item,
        score: Math.max(0, ...names.map((n) => heardScore(heard, n))),
        weakest: Math.max(0, ...names.map((n) => weakestWord(heard, n))),
        whole: Math.max(0, ...names.map((n) => squashedCloseness(heard, n))),
      };
    })
    .filter((s) => s.score >= HEARD_MIN)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { best: null, tied: [] };
  const top = scored[0].score;
  const tied = scored.filter((s) => top - s.score < HEARD_MARGIN);
  const sure = tied.length === 1 && (tied[0].weakest >= WORD_FLOOR || tied[0].whole >= WHOLE_SURE);
  return { best: sure ? tied[0].item : null, tied: tied.map((s) => s.item) };
}
