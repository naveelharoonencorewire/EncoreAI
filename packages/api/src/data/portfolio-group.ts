import type { PortfolioGroup } from '@nudge/shared';

// the plural is dropped from both sides, with nothing guessed
function normalise(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(' ')
      // a group written Wire/Cable is said aloud as wire slash cable
      .filter((word) => word !== 'slash')
      // supplies and supply have to reach the same stem, since their own groups carry App Supply and Plumbing Supplies
      .map((word) => (word.length > 4 && word.endsWith('ies') ? `${word.slice(0, -3)}y` : word))
      .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word))
      .join(' ')
  );
}

function widest(a: PortfolioGroup, b: PortfolioGroup): number {
  return b.accounts - a.accounts;
}

export function matchPortfolioGroup(groups: PortfolioGroup[], query: string): PortfolioGroup | null {
  return matchNamedGroup(groups, query, widest);
}

export function matchNamedGroup<T extends { name: string }>(
  groups: readonly T[],
  query: string,
  tiebreak: (a: T, b: T) => number,
): T | null {
  const want = normalise(query);
  if (!want) return null;
  const scored = groups.map((g) => ({ group: g, name: normalise(g.name) }));
  const exact = scored.filter((s) => s.name === want).map((s) => s.group);
  if (exact.length > 0) return [...exact].sort(tiebreak)[0];
  // lighting control has to reach Lighting Controls, so a name holding the whole phrase beats one the phrase merely contains
  const holds = scored.filter((s) => s.name.includes(want)).map((s) => s.group);
  if (holds.length > 0) return [...holds].sort(tiebreak)[0];
  // a rep asking about power supplies should still reach Power, where a bare contains would also match on a single shared letter
  const within = scored.filter((s) => want.includes(s.name)).map((s) => s.group);
  return within.length > 0 ? [...within].sort(tiebreak)[0] : null;
}

const NAME_FLOOR = 5;

// a short name is as often an ordinary word as a group (WILL, EVER), so it counts only written exactly as the group writes it, as WIRE in capitals
function writtenAsTheGroup(name: string, text: string): boolean {
  const code = name.trim();
  if (!/^[A-Za-z]{3,}$/.test(code)) return false;
  return new RegExp(`(?<![A-Za-z0-9])${code}(?![A-Za-z0-9])`).test(text);
}

// the classifier drops the product name once a period is in the question
export function groupNamedIn(names: readonly string[], text: string): string | null {
  const said = ` ${normalise(text)} `;
  const found = names
    // a whole word either side, or asking about lighting would match a group called Light and a question about nothing would match one called In
    .filter((n) => (normalise(n).length >= NAME_FLOOR ? said.includes(` ${normalise(n)} `) : writtenAsTheGroup(n, text)))
    .sort((a, b) => normalise(b).length - normalise(a).length);
  return found[0] ?? null;
}

// lighting is one group at one distributor and forty at another (Lighting Dimmers, Led Landscape Lighting), so every group holding the phrase is read
export function groupsHolding(names: readonly string[], phrase: string): string[] {
  const want = ` ${normalise(phrase)} `;
  return names.filter((n) => ` ${normalise(n)} `.includes(want));
}

// a short capital code that starts the word, or keeps its consonants in order to its last letter, LTNG for lighting, where GEAR is not generators
export function codeShortens(code: string, word: string): boolean {
  if (!/^[A-Z]{3,6}$/.test(code)) return false;
  const c = code.toLowerCase();
  const w = normalise(word);
  if (!/^[a-z]+$/.test(w) || w.length < c.length) return false;
  if (w.startsWith(c)) return true;
  if (/[aeiou]/.test(c.slice(1)) || w[0] !== c[0] || w[w.length - 1] !== c[c.length - 1]) return false;
  let at = 0;
  for (const ch of w) if (ch === c[at]) at++;
  return at === c.length;
}

// every group a rep's word reaches, by name or by their own code for it
export function groupsForWord(names: readonly string[], phrase: string): string[] {
  const words = normalise(phrase).split(' ').filter(Boolean);
  const coded = words.length === 1 ? names.filter((n) => codeShortens(n, words[0])) : [];
  return [...new Set([...groupsHolding(names, phrase), ...coded])];
}

const PANELBOARD = /\bpanelboard\b/;

// panelboards are power distribution gear named for the circuits they feed, so a word reaching them counts them only when it names them
export function leaderGroups(names: readonly string[], phrase: string): { read: string[]; leftOut: string[] } {
  const reached = groupsForWord(names, phrase);
  if (PANELBOARD.test(normalise(phrase))) return { read: reached, leftOut: [] };
  const panel = (n: string): boolean => PANELBOARD.test(normalise(n));
  return { read: reached.filter((n) => !panel(n)), leftOut: reached.filter(panel) };
}

// words any question about selling holds, or "Lutron Vive products" alone would reach a group called Published Products
const NOT_A_GROUP = new Set(
  'opportunity whisper missing upside wallet share customer account client across where which what biggest largest specifically sell selling want more most best show give list tell their them they your mine with from about product item'.split(
    ' ',
  ),
);

// the group a rep asks about, by the model's reading first, then a group named whole, then any one word that reaches a group or the code it goes by
export function opportunityGroupIn(names: readonly string[], text: string, read: string | null): string | null {
  if (read && groupsForWord(names, read).length > 0) return read;
  const whole = groupNamedIn(names, text);
  if (whole) return whole;
  const words = normalise(text)
    .split(' ')
    .filter((w) => w.length >= 4 && !NOT_A_GROUP.has(w));
  return words.find((w) => groupsForWord(names, w).length > 0) ?? null;
}
