import { editDistance } from '@nudge/shared';

// a category name is read as its words, so WIRE/COPPER is the words wire and copper in either order
function wordsOf(s: string): string[] {
  return s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0);
}

// a plural said for a singular name is the same word
function sameWord(said: string, own: string): boolean {
  return said === own || said === `${own}s` || own === `${said}s`;
}

// every word asked has to be one of the category's words, and part of a name is tried only once no category holds the words whole
export function categoriesForWords(query: string, categories: readonly string[]): string[] {
  const asked = wordsOf(query);
  if (asked.length === 0) return [];
  const whole = categories.filter((c) => {
    const own = wordsOf(c);
    return asked.every((w) => own.some((o) => sameWord(w, o)));
  });
  if (whole.length > 0) return whole;
  const q = query.trim().toLowerCase();
  return categories.filter((c) => c.toLowerCase().includes(q));
}

// one letter off a word of three letters or fewer is most of the word, so those stay exact
function nearWord(said: string, own: string): boolean {
  if (sameWord(said, own)) return true;
  if (said.length <= 3 || own.length <= 3) return false;
  return editDistance(said, own) <= 1 || (said.endsWith('s') && editDistance(said.slice(0, -1), own) <= 1);
}

// the categories a misspelled ask could mean, which are offered as a pick and never totalled until one is picked
export function categoriesNearWords(query: string, categories: readonly string[]): string[] {
  const asked = wordsOf(query);
  if (asked.length === 0) return [];
  return categories.filter((c) => {
    const own = wordsOf(c);
    return asked.every((w) => own.some((o) => nearWord(w, o)));
  });
}
