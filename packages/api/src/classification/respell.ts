import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { editDistance } from '@nudge/shared';

export const RESPELL_BRIEF = [
  'You correct the spelling in a question a sales rep typed.',
  'Return the question with the misspelt words corrected and nothing else changed: the same words in the same order, the same punctuation, no rewording, no word added or removed, no word split or joined.',
  'Leave alone the names of companies, people and places, product and brand names, part numbers, codes and abbreviations, even when they look misspelt.',
  'If nothing needs correcting, return the question exactly as it was. Answer with the question only.',
].join('\n');

let english: Set<string> | null = null;

// read once, on the first typed question that needs it, from the package's own file since the package itself is an ES module
function englishWords(): Set<string> {
  if (!english) english = new Set(readFileSync(join(dirname(require.resolve('word-list')), 'words.txt'), 'utf8').split(/\r?\n/));
  return english;
}

// the list holds no contraction, so "didn't" is read as did and "can't" as can
function base(word: string): string {
  const w = word.toLowerCase().replace(/\u2019/g, "'");
  if (/n't$/.test(w)) return w.slice(0, -3);
  return w.replace(/'(?:s|re|ve|ll|d|m)$/, '');
}

function isEnglish(word: string): boolean {
  const words = englishWords();
  const b = base(word);
  return words.has(b) || (/n't$/.test(word.toLowerCase().replace(/\u2019/g, "'")) && words.has(`${b}n`));
}

const core = (token: string): string => token.replace(/^[^A-Za-z0-9&]+|[^A-Za-z0-9&]+$/g, '');

// a capital, a digit or an ampersand marks a name or a code, which the list doesn't hold and nothing may respell
function maySpellWrong(word: string): boolean {
  return word.length > 2 && !/[A-Z0-9&]/.test(word);
}

export function accountWordsOf(names: readonly string[]): Set<string> {
  return new Set(names.flatMap((n) => n.toLowerCase().split(/[^a-z0-9&']+/)).filter((w) => w.length > 0));
}

export function unknownWords(text: string, accountWords: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const token of String(text ?? '').split(/\s+/)) {
    const word = core(token);
    if (!maySpellWrong(word) || accountWords.has(word.toLowerCase())) continue;
    const parts = word.split(/[-./]+/).filter((p) => p.length > 0);
    if (parts.some((p) => p.length > 2 && !isEnglish(p) && !accountWords.has(p.toLowerCase()))) out.push(word);
  }
  return out;
}

// a short word is as likely a trade abbreviation one letter from English (thhn, sccr) as a slip, and the router reads a short slip anyway
const mostLetters = (length: number): number => (length <= 4 ? 0 : length <= 7 ? 1 : 2);

function closeEnough(typed: string, fixed: string): boolean {
  const most = mostLetters(typed.length);
  return most > 0 && editDistance(typed.toLowerCase(), fixed.toLowerCase()) <= most;
}

const nearest = new Map<string, boolean>();

// a word with no English word close enough for the guard to take could never be fixed, so it spends no call
function hasANeighbour(part: string): boolean {
  const w = part.toLowerCase();
  const known = nearest.get(w);
  if (known !== undefined) return known;
  const most = mostLetters(w.length);
  let found = false;
  if (most > 0) {
    for (const e of englishWords()) {
      if (Math.abs(e.length - w.length) <= most && editDistance(w, e) <= most) {
        found = true;
        break;
      }
    }
  }
  nearest.set(w, found);
  return found;
}

export function fixableWords(text: string, accountWords: ReadonlySet<string>): string[] {
  return unknownWords(text, accountWords).filter((word) =>
    word.split(/[-./]+/).some((p) => p.length > 2 && !isEnglish(p) && !accountWords.has(p.toLowerCase()) && hasANeighbour(p)),
  );
}

// only a word the list didn't hold may change, and only into a word it does hold a few letters away, so a rewording or a renamed account is thrown away
export function keptRespelling(typed: string, fixed: string, unknown: readonly string[]): string {
  const was = typed.split(/(\s+)/);
  const now = fixed.trim().split(/(\s+)/);
  if (was.length !== now.length) return typed;
  const mayChange = new Set(unknown);
  return was
    .map((token, i) => {
      const from = core(token);
      const to = core(now[i]);
      if (from === to || !mayChange.has(from) || !to || /[A-Z0-9&]/.test(to.slice(1)) || !closeEnough(from, to)) return token;
      if (!to.split(/[-./]+/).every((p) => p.length <= 2 || isEnglish(p))) return token;
      return token.replace(from, to);
    })
    .join('');
}
