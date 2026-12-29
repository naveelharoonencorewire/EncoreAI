import {
  acceptsFollowUp,
  asksForPublished,
  nearAccountsQuestion,
  readSourceChoice,
  SEARCH_THE_WEB,
  webLookupQuestion,
} from '@nudge/shared';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import { repWords } from './pipeline-result';
import type { PipelineResult } from './pipeline-result';
import { shownName } from './answer-shapes';
import { sameFirstWord } from '../resolution/entity-resolution.service';
import { theBranchTyped } from '../resolution/near-accounts';
import type { ResolutionCandidate } from '../resolution/entity-resolution.service';

const NEAR_MS = 2500;

const plain = (name: string): string => name.trim().toLowerCase();

export function withinMs<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// typed only, since a spoken name is matched by how it sounds, and the model only narrows the book's own names, so it can never offer a stranger
export async function nearByTheModel(t: RoutedTurn, typed: string): Promise<ResolutionCandidate[]> {
  const llm = t.deps.answers.llm;
  if (t.voice || process.env.NUDGE_NEAR_ACCOUNTS === 'off' || !llm.nearAccounts || !typed.trim()) return [];
  const book = await t.deps.resolver.namesStartingNear(typed, t.scope).catch(() => [] as ResolutionCandidate[]);
  if (book.length === 0) return [];
  const picked = await t
    .timed('resolve', 'ok', () => withinMs(NEAR_MS, llm.nearAccounts!({ typed, names: [...new Set(book.map((c) => c.name))] })))
    .catch(() => null);
  if (!picked || picked.length === 0) {
    t.annotate(`the small model read none of ${book.length} names in their book as "${typed}"`);
    return [];
  }
  const read = picked.flatMap((name) => book.filter((c) => c.name === name)).slice(0, picked.length);
  const near = theBranchTyped(
    typed,
    read.filter((c) => sameFirstWord(typed, c.name)),
    book,
  );
  if (near.length === 0) {
    t.annotate(
      `the small model read "${typed}" as ${read.map((c) => c.name).join(', ')}, none starting with its first word, so none was offered`,
    );
    return [];
  }
  t.annotate(`the small model read "${typed}" as ${near.map((c) => c.name).join(', ')}, from ${book.length} names in their book`);
  return near;
}

// a name matching nothing in the book is asked about before the web is searched, since a rep's own account typed loosely reads just like a stranger
export async function askBeforeTheWeb(
  t: RoutedTurn,
  company: string,
  profiled = false,
  nearRead?: ResolutionCandidate[],
): Promise<PipelineResult | null> {
  const { state, voice, resuming, annotate } = t;
  const said = repWords(t.askedText, voice) || t.askedText;
  const cleared = state.webCleared ?? [];
  if (cleared.includes(plain(company)) || (t.carried && plain(t.carried) === plain(company))) return null;
  // the rep who chose the published record, or whose words already ask for it, has answered the question
  if (t.sourceChosen === 'published' || asksForPublished(said)) {
    state.webCleared = [...cleared, plain(company)];
    return null;
  }
  const name = shownName(company);
  const originalText = resuming?.originalText ?? t.askedText;
  const c = t.turn.classification;
  const reading = t.intent === 'research' ? { needs: c.researchNeeds ?? null, site: c.researchSite ?? null } : undefined;
  const route = profiled ? { profiled } : {};
  state.pendingFollowUp = null;
  state.clarifyStreak += 1;
  const near = nearRead ?? (await nearByTheModel(t, company));
  if (near.length > 0) {
    const opts = near.map((c) => `${c.name} (${c.label})`);
    const q = nearAccountsQuestion(name, opts);
    state.pendingClarification = { question: q, expecting: 'customer', candidates: opts, originalText, orWeb: company, reading, ...route };
    t.deps.stateStore.save(state);
    return finishTurn(t, 'clarify', null, q, [...opts, SEARCH_THE_WEB], null, null, null);
  }
  const q = webLookupQuestion(name);
  state.pendingClarification = { question: q, expecting: 'web_lookup', candidates: [company], originalText, reading, ...route };
  t.deps.stateStore.save(state);
  annotate(`"${company}" matches nothing in their book, so whether to look it up on the web was asked before searching`);
  return finishTurn(t, 'clarify', null, q, [SEARCH_THE_WEB], null, null, null);
}

export function saysYesToTheWeb(said: string): boolean {
  return acceptsFollowUp(said) || readSourceChoice(said) === 'published';
}
