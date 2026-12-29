import { CLARIFY_MAX } from '@nudge/shared';

export const NEAR_ACCOUNTS_MAX = CLARIFY_MAX;

export const NEAR_ACCOUNTS_BRIEF = [
  'A sales rep typed the name of a company. Below it is a list of the accounts the rep holds.',
  'Their account names are often abbreviated (ELEC for electric, SPLY for supply, MFG for manufacturing), carry a branch number and a town, and the rep may have misspelt the name, written it out in full, left out the town or typed a wrong branch number.',
  `Return the accounts from the list the rep could have meant, most likely first, at most ${NEAR_ACCOUNTS_MAX}, each written exactly as it appears in the list.`,
  'A different company that only shares a common word such as Electric, Supply or Services is not a match. If none could be meant, return an empty list.',
  'Answer with JSON only: {"names": ["..."]}',
].join('\n');

export function nearAccountsPrompt(typed: string, names: readonly string[]): string {
  return [`Typed: ${typed}`, 'Accounts:', ...names.map((n) => `- ${n}`)].join('\n');
}

const BRANCH_NUMBER = /(?:\bBR|\bBRANCH|\bSTORE|#)\s*-?\s*(\d+)\b/i;

const branchOf = (name: string): { stem: string; number: string } | null => {
  const m = BRANCH_NUMBER.exec(name);
  return m ? { stem: name.slice(0, m.index).trim().toLowerCase(), number: String(Number(m[1])) } : null;
};

// one digit dropped, added or, past a single digit, changed, since a one-digit number changed is every other branch under ten
function aSlipOf(typed: string, other: string): boolean {
  if (typed === other) return false;
  if (typed.length === other.length) return typed.length > 1 && [...typed].filter((d, i) => d !== other[i]).length === 1;
  const [short, long] = typed.length < other.length ? [typed, other] : [other, typed];
  return long.length === short.length + 1 && [...long].some((_, i) => long.slice(0, i) + long.slice(i + 1) === short);
}

// the model names the company and the book its branches, so the branch whose number was typed is offered even when the model left it out
export function theBranchTyped<T extends { name: string }>(typed: string, picks: readonly T[], book: readonly T[] = picks): T[] {
  const typedNumber = branchOf(typed)?.number;
  if (!typedNumber) return [...picks];
  const stems = new Set(picks.map((p) => branchOf(p.name)?.stem).filter((s): s is string => !!s));
  const branches = book.flatMap((c) => {
    const b = branchOf(c.name);
    return b && stems.has(b.stem) ? [{ c, number: b.number }] : [];
  });
  const same = branches.filter((b) => b.number === typedNumber);
  if (same.length === 1) return [same[0].c];
  if (same.length > 1) return [...new Set([...same.map((b) => b.c), ...picks])].slice(0, NEAR_ACCOUNTS_MAX);
  const slips = branches
    .filter((b) => aSlipOf(typedNumber, b.number))
    .sort((a, b) => Math.abs(Number(a.number) - Number(typedNumber)) - Math.abs(Number(b.number) - Number(typedNumber)))
    .map((b) => b.c);
  return [...new Set([...slips, ...picks])].slice(0, NEAR_ACCOUNTS_MAX);
}

// only a name on the list counts, so the model can narrow the book but never add to it
export function nearAccountsFrom(content: string, names: readonly string[]): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  const said = (parsed as { names?: unknown })?.names;
  if (!Array.isArray(said)) return [];
  const listed = new Map(names.map((n) => [n.trim().toLowerCase(), n]));
  const kept: string[] = [];
  for (const s of said) {
    const hit = typeof s === 'string' ? listed.get(s.trim().toLowerCase()) : undefined;
    if (hit && !kept.includes(hit)) kept.push(hit);
  }
  return kept.slice(0, NEAR_ACCOUNTS_MAX);
}
