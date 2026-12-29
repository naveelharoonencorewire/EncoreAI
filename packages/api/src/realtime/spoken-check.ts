// deliberately not number-words, see UNCHECKED below
const NUMERIC = /-?\$?\d[\d,]*(?:\.\d+)?%?/g;

export const UNCHECKED = 'number-words, and figures said against the wrong label';

export interface SpokenCheck {
  ok: boolean;
  matched: string[];
  carried: string[];
  unsupported: string[];
}

// compared on digits alone, so "$24,035", "24,035" and "24035" are one figure
function normalise(token: string): string {
  return token.replace(/[^0-9.]/g, '').replace(/\.0+$/, '');
}

function figuresIn(text: string): string[] {
  return (text.match(NUMERIC) ?? []).map(normalise).filter((t) => t !== '');
}

// split because inventing a figure and carrying one over are different failures and a mixed count hides which
export function checkSpoken(spoken: string, served: readonly string[], earlier: readonly string[] = []): SpokenCheck {
  const allowed = new Set(served.flatMap(figuresIn));
  const known = new Set(earlier.flatMap(figuresIn));

  const matched: string[] = [];
  const carried: string[] = [];
  const unsupported: string[] = [];

  for (const token of figuresIn(spoken)) {
    if (allowed.has(token)) matched.push(token);
    else if (known.has(token)) carried.push(token);
    else unsupported.push(token);
  }
  return { ok: carried.length === 0 && unsupported.length === 0, matched, carried, unsupported };
}
