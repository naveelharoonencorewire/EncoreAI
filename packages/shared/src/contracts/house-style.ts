// the em and en dashes, written as escapes so the pattern is readable, where the glyphs would be two near-identical marks
const LONG_DASH = /\s*[\u2013\u2014]\s*/g;
// a currency sign after the dash counts too, or a dollar range is served as two figures with a comma between them
const NUMERIC_RANGE = /(\d%?)\s*[\u2013\u2014]\s*([$\u00a3\u20ac]?\d)/g;
// a grade or a model joined to a number, K to 12 in a school or a part series, which is one word and not two clauses
const JOINED_CODE = /\b([A-Za-z]{1,3})[\u2013\u2014](\d)/g;

export function withoutLongDashes(text: string): string {
  if (typeof text !== 'string') return '';
  return text.replace(NUMERIC_RANGE, '$1 to $2').replace(JOINED_CODE, '$1-$2').replace(LONG_DASH, ', ');
}

// what the model writes itself is shown as it came, so its curly quotes would sit beside the straight ones in every other line
export function withStraightQuotes(text: string): string {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"');
}

// a name ending in s takes the apostrophe alone, so a fixed line never writes "Enterprises's"
export function possessive(name: string): string {
  if (/['\u2019]s$/i.test(name)) return name;
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

export function questionInHouseStyle(text: string): string {
  return withStraightQuotes(withoutLongDashes(text));
}

export function houseStyle<T extends object>(answer: T): T {
  const out = { ...answer } as Record<string, unknown>;
  for (const [key, value] of Object.entries(out)) {
    if (typeof value === 'string') out[key] = questionInHouseStyle(value);
    else if (Array.isArray(value)) {
      out[key] = value.map((v) => (typeof v === 'string' ? questionInHouseStyle(v) : v));
    }
  }
  return out as T;
}
