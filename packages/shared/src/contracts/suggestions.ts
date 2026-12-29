import { possessive } from './house-style';

export const WHAT_NUDGE_CAN_DO = 'What can Nudge do?';

export const STARTER_COUNT = 3;

export interface Suggestions {
  questions: string[];
  firstVisit: boolean;
}

const ANGLES: Array<{ asked: RegExp; question: (account: string) => string }> = [
  { asked: /\bstopped\b|\blapsed\b|\bno longer\b/i, question: (a) => `What has ${a} stopped buying?` },
  { asked: /\bbrief\b|\bbriefing\b|\bmeeting\b|\bcall\b/i, question: (a) => `Brief me on ${a} before my meeting` },
  { asked: /\btrend\w*\b|\bgrow\w*\b|\blast year\b/i, question: (a) => `How are ${possessive(a)} sales trending?` },
  { asked: /\bnothing in\b|\bnot buying\b|\bmissing\b|\bgaps?\b/i, question: (a) => `What does ${a} buy nothing in?` },
];

const WHOLE_BOOK = [
  'Which of my accounts are falling?',
  'Which of my accounts have the most opportunity?',
  'Who are my largest customers?',
];

const SUFFIX = /\b(inc|llc|ltd|co|corp|corporation|company|the|plc|lp)\b/g;

function plain(text: string): string {
  return ` ${String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(SUFFIX, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

function accountsIn(recent: readonly string[], accounts: readonly string[]): string[] {
  const named = accounts.map((name) => ({ name, key: plain(name) })).filter((a) => a.key.trim().length >= 3);
  const found: string[] = [];
  for (const asked of recent) {
    const said = plain(asked);
    // the longest name first, so "Williams Collective East" is not read as "Williams Collective"
    const hit = named.filter((a) => said.includes(a.key)).sort((x, y) => y.key.length - x.key.length)[0];
    if (hit && !found.includes(hit.name)) found.push(hit.name);
  }
  return found;
}

function freshAngle(account: string, recent: readonly string[]): string {
  const aboutIt = recent.filter((q) => plain(q).includes(plain(account)));
  const angle = ANGLES.find((a) => !aboutIt.some((q) => a.asked.test(q))) ?? ANGLES[0];
  return angle.question(account);
}

export function suggestionsFor(recent: readonly string[], accounts: readonly string[], sample: string | null): Suggestions {
  if (recent.length === 0) {
    return {
      firstVisit: true,
      questions: [WHAT_NUDGE_CAN_DO, sample ? `Brief me on ${sample} before my meeting` : WHOLE_BOOK[2], WHOLE_BOOK[0]],
    };
  }
  const picks = accountsIn(recent, accounts)
    .slice(0, 2)
    .map((a) => freshAngle(a, recent));
  const askedBook = (q: string): boolean => recent.some((r) => plain(r) === plain(q));
  const fill = [...WHOLE_BOOK.filter((q) => !askedBook(q)), ...(sample ? [freshAngle(sample, recent)] : []), ...WHOLE_BOOK];
  const questions: string[] = [];
  for (const q of [...picks, ...fill]) {
    if (questions.length === STARTER_COUNT) break;
    if (!questions.includes(q)) questions.push(q);
  }
  return { firstVisit: false, questions };
}
