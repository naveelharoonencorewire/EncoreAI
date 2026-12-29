import { describeFollowUp } from './also-asked';
import type { ConversationState } from './conversation-state';
import type { IntentName } from '../intents';
import { JOB_READING_LINES } from './job-facts';
import type { JobFacts } from './job-facts';

// one typed turn as code wrote it down, so what came before is told from what was served and never from what a model remembers
export interface TurnNote {
  turn: number;
  asked: string;
  // the request resumed by a short confirmation, kept beside the actual words
  answeredQuestion?: string;
  // The route actually served when the request received an answer.
  answeredIntent?: IntentName;
  // the kind of answer it got, in words and with no figure
  got: string;
  custId: number | null;
  account: string | null;
  // what was said back, read only by the note writer and never shown to the router or the answer writer
  said: string;
}

export interface InPassing {
  turn: number;
  rep: string;
  nudge: string;
}

// what the rep is after, in the model's words with every figure taken out by code
export interface MemoryNote {
  text: string;
  turn: number;
  custId: number | null;
}

export interface MemoryNoteInput {
  previous: string | null;
  turns: readonly { rep: string; nudge: string }[];
  job?: JobFacts | null;
}

// the note and the job read in the one call, the job left raw for code to check
export interface MemoryReading {
  note: string;
  job: unknown;
}

export const TURNS_REMEMBERED = 6;

export const NOTE_EVERY = 3;

const NOTE_WORDS = 130;

const ASKED_CHARS = 200;

const SAID_CHARS = 600;

export const MEMORY_NOTE_BRIEF = [
  'You keep a short running note of what a sales rep is after in a conversation with their sales assistant, Nudge.',
  'You are given the note so far, if there is one, and the latest turns: what the rep asked and what Nudge answered.',
  'Write the note again in plain prose, about 100 words: which accounts they are working on, what they are trying to get done, and what they have already been told, in words and in brief, never as a list of items.',
  'Describe their goal and never guess which answer they will ask for next, since the next question decides that.',
  // a remembered figure has lost its period and basis, and code takes out any sentence holding one, so the meaning has to be in words
  'In the note, never write a number, an amount, a percentage, a count or a date. Say what a figure meant instead, as in "wire is their growth line" or "their margin sits under their peers".',
  'Never add anything the turns do not show, and drop what the rep has moved on from.',
  ...JOB_READING_LINES,
  'Return strict JSON: { "note": string, "job": object|null }.',
].join('\n');

const NUMBER_WORDS =
  /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?|percent|per\s*cent|twice|double[ds]?|triple[ds]?|halved|grand)\b/i;

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function holdsAFigure(sentence: string, names: readonly string[]): boolean {
  // a digit inside an account's own name is part of the name, never a figure
  const left = names
    .filter((n) => /\d/.test(n))
    .sort((a, b) => b.length - a.length)
    .reduce((s, n) => s.replace(new RegExp(escaped(n), 'gi'), ' '), sentence);
  return /\d|[$\u00a3\u20ac%]/.test(left) || NUMBER_WORDS.test(left);
}

// a sentence with a figure goes whole, since one with the figure cut out of it reads as a different claim
export function withoutFigureSentences(text: string, names: readonly string[] = []): string {
  const kept = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.length > 0 && !holdsAFigure(s, names));
  const out: string[] = [];
  let words = 0;
  for (const s of kept) {
    words += s.split(/\s+/).length;
    if (words > NOTE_WORDS && out.length > 0) break;
    out.push(s);
  }
  return out.join(' ');
}

const FOLLOWS_ON = /^\s*(?:and|(?:the\s+)?same(?:\s+again)?\s+for|what\s+about|how\s+about|now)\b/i;

// the words of a follow-up that repeats the turn before it for another account or period, as in "and Acme?" or "same for Acme"
export function followsOn(text: string): boolean {
  return FOLLOWS_ON.test(String(text ?? ''));
}

export function memoryReadingFrom(content: string): MemoryReading {
  try {
    const parsed = JSON.parse(content) as { note?: unknown; job?: unknown };
    return { note: String(parsed?.note ?? '').trim(), job: parsed?.job ?? null };
  } catch {
    return { note: '', job: null };
  }
}

const clipped = (s: string, n: number): string => {
  const t = String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n - 3).trimEnd()}...` : t;
};

export function withTurnNote(state: ConversationState, note: TurnNote): void {
  const kept = {
    ...note,
    asked: clipped(note.asked, ASKED_CHARS),
    said: clipped(note.said, SAID_CHARS),
    ...(note.answeredQuestion ? { answeredQuestion: clipped(note.answeredQuestion, ASKED_CHARS) } : {}),
  };
  state.turnNotes = [...(state.turnNotes ?? []), kept].slice(-TURNS_REMEMBERED);
}

const IN_PASSING = 'a reply in passing, with nothing from their data';

export function withInPassing(state: ConversationState, rep: string, nudge: string): void {
  const kept = { turn: state.turnNo ?? 0, rep: clipped(rep, ASKED_CHARS), nudge: clipped(nudge, SAID_CHARS) };
  state.inPassing = [...(state.inPassing ?? []), kept].slice(-TURNS_REMEMBERED);
}

export function accountsNoted(state: ConversationState): string[] {
  const names = (state.turnNotes ?? []).map((n) => n.account).filter((a): a is string => Boolean(a));
  if (state.activeCustomer) names.push(state.activeCustomer.name);
  return [...new Set(names)];
}

// due every few turns, and as soon as the rep moves to another account, since the note is mostly about which one they are on
export function noteDue(state: ConversationState): boolean {
  const notes = state.turnNotes ?? [];
  const latest = notes[notes.length - 1];
  if (!latest) return false;
  const last = state.memoryNote ?? null;
  const since = notes.filter((n) => n.turn > (last?.turn ?? 0)).length;
  if (since === 0) return false;
  if (since >= NOTE_EVERY) return true;
  return latest.custId !== null && latest.custId !== (last?.custId ?? null);
}

export function noteTurns(state: ConversationState): { rep: string; nudge: string }[] {
  const after = state.memoryNote?.turn ?? 0;
  const noted = (state.turnNotes ?? []).filter((n) => n.turn > after).map((n) => ({ turn: n.turn, rep: n.asked, nudge: n.said || n.got }));
  // one said in passing comes after the turn it is numbered with, so it is still unread when the note was written at that turn
  const passing = (state.inPassing ?? []).filter((p) => p.turn >= after).map((p) => ({ ...p, turn: p.turn + 0.5 }));
  return [...noted, ...passing].sort((a, b) => a.turn - b.turn).map(({ rep, nudge }) => ({ rep, nudge }));
}

function coveredLines(state: ConversationState): string[] {
  const names = new Map<number, string>();
  for (const n of state.turnNotes ?? []) if (n.custId !== null && n.account) names.set(n.custId, n.account);
  if (state.activeCustomer) names.set(state.activeCustomer.custId, state.activeCustomer.name);
  const out: string[] = [];
  for (const [id, views] of Object.entries(state.served ?? {})) {
    const name = names.get(Number(id));
    if (!name) continue;
    const given = views.filter((s) => !s.empty);
    const topics = [...new Set(given.map((s) => describeFollowUp(s.view)).filter((t): t is string => Boolean(t)))];
    if (topics.length > 0) out.push(`Already covered for ${name}: ${topics.join('; ')}.`);
  }
  return out;
}

// for the writer every line holding a figure goes, since a figure the rep typed earlier is not one this turn served
export function memoryLines(state: ConversationState | null, forWriter = false, withNote = true): string[] {
  if (!state) return [];
  const names = accountsNoted(state);
  const keep = (line: string): boolean => !forWriter || !holdsAFigure(line, names);
  const noted = (state.turnNotes ?? []).map((n) => ({ turn: n.turn, lines: [`Rep: ${n.asked}`, `Nudge: ${n.got}`] }));
  // a spoken reply with no tool reads as a typed reply in passing does, after the turn it followed
  const passing = (state.inPassing ?? []).map((p) => ({ turn: p.turn + 0.5, lines: [`Rep: ${p.rep}`, `Nudge: ${IN_PASSING}`] }));
  const turns = [...noted, ...passing]
    .sort((a, b) => a.turn - b.turn)
    .flatMap((x) => x.lines)
    .filter(keep);
  const covered = coveredLines(state).filter(keep);
  const note = withNote && state.memoryNote?.text ? withoutFigureSentences(state.memoryNote.text, names) : '';
  // the note goes first and the latest turn last, since a follow-up repeats the latest turn and never what the note says the rep wants
  const lines = (n: string, c: string[], t: string[]): string[] => [
    ...(n ? [`Background, written a few turns ago, on what the rep is working on: ${n}`] : []),
    ...c,
    ...(t.length > 0 ? ['Earlier turns, oldest first, the last one being the turn just before this question:', ...t] : []),
  ];
  // over the cap the oldest turns go first, then the note, then what was covered, and the turn just before goes last of all
  let [n, c, t] = [note, covered, turns];
  const over = (): boolean => utf8Bytes(lines(n, c, t).join('\n')) > MEMORY_MAX_BYTES;
  while (over() && t.length > 2) t = t.slice(1);
  if (over()) n = '';
  while (over() && c.length > 0) c = c.slice(1);
  while (over() && t.length > 0) t = t.slice(1);
  return lines(n, c, t);
}

// six turns at their clipped lengths and a note run to about 3 KB of English, so this bounds wide characters and a long covered list, not a normal session
export const MEMORY_MAX_BYTES = 4000;

// counted by code point, since the shared package runs in the browser and in Node and neither's encoder is in its types
function utf8Bytes(text: string): number {
  let n = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}
