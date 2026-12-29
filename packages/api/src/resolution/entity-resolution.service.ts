import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  accountNumberGiven,
  accountNumberIn,
  CLARIFY_MAX,
  nameWindowsIn,
  opensLikeAName,
  pointsAtAccountInPlay,
  rankHeard,
  spokenAccountNameKey,
  withoutAccents,
  withoutTypeLabel,
  shownCustomerType,
} from '@nudge/shared';
import type { CustomerRef, PermissionScope } from '@nudge/shared';
import { DATA_PROVIDER } from '../data/data-provider';
import type { CustomerRecord, NudgeDataProvider } from '../data/data-provider';
import { CacheService, scopeHash } from '../cache/cache.service';
import { accountWordsOf } from '../classification/respell';
import { AsyncLocalStorage } from 'node:async_hooks';

const CUSTOMER_LIST_TTL_MS = 5 * 60 * 1000;

// the most book names handed to the small model for one typed name, about 2,000 tokens
const NAMES_NEAR_MAX = 250;

export interface ResolutionCandidate {
  custId: number;
  name: string;
  label: string;
}

export type ResolveChannel = 'text' | 'voice';

export interface ResolutionResult {
  // no_figures is an account of theirs the answer layer does not carry, which is a different thing from one they may not see
  status: 'resolved' | 'ambiguous' | 'none' | 'no_figures';
  customer?: CustomerRef;
  candidates?: ResolutionCandidate[];
  totalMatches?: number;
  ambiguousSpokenNumber?: true;
}

function normalize(s: string): string {
  return withoutAccents(s)
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\bincorporated\b/g, 'inc')
    .replace(/\b(?:[a-z] ){1,}[a-z]\b/g, (initials) => initials.replace(/ /g, ''))
    .trim();
}

// a hyphen in a name is heard as a gap or as nothing at all
function squash(s: string): string {
  return normalize(s).replace(/ /g, '');
}

// what recognition hears in place of a single letter
const HOMOPHONES: Readonly<Record<string, string>> = {
  eye: 'i',
  aye: 'i',
  // safe because it only ever matches a real account
  ai: 'i',
  are: 'r',
  bee: 'b',
  sea: 'c',
  see: 'c',
  gee: 'g',
  jay: 'j',
  kay: 'k',
  queue: 'q',
  why: 'y',
};

// an ordinal is heard as a word and written in a name as digits (1ST GEN REALTY), or the other way round
const ORDINAL_WORDS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
];
const ORDINAL_DIGITS: Readonly<Record<string, string>> = Object.fromEntries(
  ORDINAL_WORDS.map((word, i) => [word, `${i + 1}${i + 1 > 3 ? 'th' : ['st', 'nd', 'rd'][i]}`]),
);
const ORDINAL_SPELT: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(ORDINAL_DIGITS).map(([word, digits]) => [digits, word]),
);

function spokenForms(name: string): string[] {
  const words = normalize(name).split(' ').filter(Boolean);
  const swapped = words.map((w) => HOMOPHONES[w] ?? ORDINAL_DIGITS[w] ?? w);
  const spelt = words.map((w) => ORDINAL_SPELT[w] ?? w);
  const forms = new Set([squash(name), swapped.join(''), spelt.join('')]);
  return [...forms].filter(Boolean);
}

@Injectable()
export class EntityResolutionService {
  private readonly logger = new Logger('resolve');
  private readonly selections = new AsyncLocalStorage<{ scope: string; accounts: readonly CustomerRef[] }>();

  withSelectedAccounts<T>(accounts: readonly CustomerRef[], scope: PermissionScope, work: () => T): T {
    return this.selections.run({ scope: scopeHash(scope), accounts }, work);
  }

  selectedAccounts(scope: PermissionScope): CustomerRef[] {
    const selected = this.selections.getStore();
    return selected?.scope === scopeHash(scope) ? selected.accounts.filter((a) => scope.custIds.includes(a.custId)) : [];
  }

  constructor(
    @Inject(DATA_PROVIDER) private readonly data: NudgeDataProvider,
    private readonly cache: CacheService,
  ) {}

  // a maker is never read as the account it sounds like
  async knownAccount(name: string | null, scope: PermissionScope): Promise<ResolutionResult> {
    return this.match(name, scope, null);
  }

  async knownAccountOrNone(name: string | null, scope: PermissionScope): Promise<ResolutionResult> {
    try {
      return await this.knownAccount(name, scope);
    } catch (e) {
      this.logger.warn(
        `could not check whether "${name ?? ''}" is one of their accounts, answering without the source choice: ${(e as Error).message}`,
      );
      return { status: 'none' };
    }
  }

  // every word of the rep's account names, so a name typed in lower case is never taken for a misspelling
  async accountWords(scope: PermissionScope): Promise<ReadonlySet<string>> {
    return this.cache.getOrSet(`account-words|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, async () => {
      const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
        this.data.listCustomers(scope.custIds),
      );
      return accountWordsOf(customers.map((c) => c.name));
    });
  }

  // the whole book from the same cached read the name lookups use, so a caller with its own matcher reads it once per scope
  async accountList(scope: PermissionScope): Promise<CustomerRef[]> {
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    return customers.map(ref);
  }

  // the names in their own book that start as the typed name does, narrowed to its first two letters when one is too many to hand over
  async namesStartingNear(typed: string, scope: PermissionScope): Promise<ResolutionCandidate[]> {
    const t = normalize(typed).replace(/ /g, '');
    if (t.length < 3) return [];
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    const from = (n: number): CustomerRecord[] => customers.filter((c) => normalize(c.name).startsWith(t.slice(0, n)));
    const one = from(1);
    const near = one.length > NAMES_NEAR_MAX ? from(2) : one;
    return near.length > NAMES_NEAR_MAX ? [] : candidatesOf(near);
  }

  // their account number first and the internal id after it, read only among accounts with figures so a number never reaches a stranger
  async accountNumbered(number: string, scope: PermissionScope): Promise<CustomerRef | null> {
    const book = await this.accountList(scope);
    const numbered = book.filter((a) => a.accountNumber === number);
    if (numbered.length > 0) return numbered.length === 1 ? numbered[0] : null;
    const byId = book.filter((a) => String(a.custId) === number);
    return byId.length === 1 ? byId[0] : null;
  }

  async searchAccounts(query: string, scope: PermissionScope) {
    const page = await this.data.searchCustomers(scope.custIds, query, 0, CLARIFY_MAX);
    const allowed = page.customers.filter((c) => scope.custIds.includes(c.custId));
    return { candidates: ambiguous(allowed).candidates ?? [], hasMore: page.hasMore };
  }

  async accountNamedIn(text: string, scope: PermissionScope): Promise<CustomerRef | null> {
    const selected = this.selectedAccounts(scope).filter((a) => normalize(text).includes(normalize(a.name)));
    if (selected.length === 1) return selected[0];
    const words = normalize(text).split(' ').filter(Boolean);
    if (words.length < 2) return null;
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    const byName = uniqueNames(customers);
    for (let size = Math.min(5, words.length); size >= 2; size--) {
      for (let at = 0; at + size <= words.length; at++) {
        const hit = byName.get(words.slice(at, at + size).join(' '));
        if (hit) return ref(hit);
      }
    }
    return null;
  }

  // words that start several of their account names name none of them alone, and left to the model they read as the trade
  async accountsStartedBy(text: string, scope: PermissionScope): Promise<{ words: string; accounts: CustomerRef[] } | null> {
    const words = normalize(text).split(' ').filter(Boolean);
    if (words.length < 2) return null;
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    const owns = customers.map((c) => ({ c, own: normalize(c.name).split(' ').filter(Boolean) }));
    for (let size = Math.min(5, words.length); size >= 2; size--) {
      for (let at = 0; at + size <= words.length; at++) {
        const said = words.slice(at, at + size);
        const hit = owns.filter(({ own }) => own.length >= size && said.every((w, i) => own[i] === w));
        if (hit.length >= 2 && hit.length <= CLARIFY_MAX) return { words: said.join(' '), accounts: hit.map(({ c }) => ref(c)) };
      }
    }
    return null;
  }

  // whether the words hold the whole name of an account in the book other than this one, shared names included, as accountsNamedIn reads names
  async namesAnotherAccount(text: string, scope: PermissionScope, account: CustomerRef): Promise<boolean> {
    const words = normalize(text).split(' ').filter(Boolean);
    if (words.length < 2) return false;
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    const own = normalize(account.name);
    const names = new Set(customers.map((c) => normalize(c.name)).filter((n) => n !== own && n.includes(' ')));
    for (let at = 0; at < words.length; at++)
      for (let size = 2; size <= Math.min(5, words.length - at); size++) if (names.has(words.slice(at, at + size).join(' '))) return true;
    return false;
  }

  async accountsNamedIn(text: string, scope: PermissionScope): Promise<CustomerRef[]> {
    const words = normalize(text).split(' ').filter(Boolean);
    if (words.length < 2) return [];
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    const byName = uniqueNames(customers);
    const found: CustomerRef[] = this.selectedAccounts(scope).filter((a) => normalize(text).includes(normalize(a.name)));
    for (let at = 0; at < words.length;) {
      let size = Math.min(5, words.length - at);
      for (; size >= 2; size--) {
        const hit = byName.get(words.slice(at, at + size).join(' '));
        if (hit && !found.some((f) => f.custId === hit.custId)) {
          found.push(ref(hit));
          break;
        }
      }
      at += size >= 2 ? size : 1;
    }
    return found;
  }

  // a lookup naming an account in lower case or misspelled has no capital for the classifier to take as a subject, and the web is then searched for a stranger
  async accountSpeltIn(text: string, scope: PermissionScope): Promise<{ named: CustomerRef | null; near: ResolutionCandidate[] }> {
    const windows = nameWindowsIn(text);
    if (windows.length === 0) return { named: null, near: [] };
    const named = await this.accountNamedIn(text, scope);
    if (named) return { named, near: [] };
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    const byName = uniqueNames(customers);
    for (const w of windows) {
      const hit = byName.get(normalize(w));
      if (hit) return { named: ref(hit), near: [] };
    }
    for (const w of windows) {
      const near = spelledWhole(customers, w);
      if (near.length > 0 && near.length <= CLARIFY_MAX) return { named: null, near: ambiguous(near).candidates ?? [] };
    }
    return { named: null, near: [] };
  }

  // speech written down a letter or two out of one account's name names that account when no other is as close
  async accountHeardIn(text: string, scope: PermissionScope): Promise<CustomerRef | null> {
    const spelt = await this.accountSpeltIn(text, scope);
    if (spelt.named) return spelt.named;
    const keys = new Set(nameWindowsIn(text).map(spokenAccountNameKey).filter(Boolean));
    if (keys.size === 0 && spelt.near.length !== 1) return null;
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    if (keys.size > 0) {
      const numbered = customers.filter((c) => scope.custIds.includes(c.custId) && keys.has(spokenAccountNameKey(c.name)));
      if (numbered.length > 0) return numbered.length === 1 ? ref(numbered[0]) : null;
    }
    if (spelt.near.length !== 1) return null;
    const hit = customers.find((c) => c.custId === spelt.near[0].custId);
    return hit ? ref(hit) : null;
  }

  // a name misspelled past the typo pass in its tail keeps its first word whole, and the next word's first letter keeps "johnson pumps" off JOHNSON ELECTRIC
  async accountStartedIn(text: string, scope: PermissionScope): Promise<ResolutionCandidate[]> {
    const windows = nameWindowsIn(text);
    if (windows.length === 0) return [];
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    for (const w of windows) {
      const [first, next] = normalize(w).split(' ');
      if (!first || !next || first.length < 5 || !opensLikeAName(w)) continue;
      const hit = customers.filter((c) => {
        const own = normalize(c.name).split(' ').filter(Boolean);
        return own.length >= 2 && own[0] === first && own[1][0] === next[0];
      });
      if (hit.length > 0 && hit.length <= CLARIFY_MAX) return ambiguous(hit).candidates ?? [];
    }
    return [];
  }

  // the model corrects a misspelled name on its own, so the account it named is checked against the words for a name typed only near it
  async spelledOnlyNear(text: string, account: CustomerRef, scope: PermissionScope): Promise<ResolutionCandidate | null> {
    // an alias is only the first word, so "adkins sysem" would count as typed whole by it
    const n = normalize(account.name);
    const said = squash(text);
    if ([n, n.replace(COMPANY_FORM, '')].some((f) => f.length > 0 && said.includes(f.replace(/ /g, '')))) return null;
    const spelt = await this.accountSpeltIn(text, scope);
    return spelt.named ? null : (spelt.near.find((c) => c.custId === account.custId) ?? null);
  }

  async comparedAccount(
    name: string,
    scope: PermissionScope,
    inPlay: CustomerRef | null,
    channel: ResolveChannel = 'text',
  ): Promise<CustomerRef | null> {
    if (pointsAtAccountInPlay(name)) return inPlay;
    const r = await this.resolve(name, scope, channel).catch(() => null);
    if (r?.status === 'resolved' && r.customer) return r.customer;
    if (r?.status !== 'ambiguous' || r.candidates?.length !== 1) return null;
    const again = await this.resolve(r.candidates[0].name, scope).catch(() => null);
    return again?.status === 'resolved' && again.customer ? again.customer : null;
  }

  async resolve(name: string | null, scope: PermissionScope, channel: ResolveChannel = 'text'): Promise<ResolutionResult> {
    return this.match(name, scope, channel);
  }

  // null channel never reaches the sound-alike step, which is the whole difference between naming an account and naming a subject
  private async match(name: string | null, scope: PermissionScope, channel: ResolveChannel | null): Promise<ResolutionResult> {
    if (!name) return { status: 'none' };
    const selected = this.selectedAccounts(scope).filter((a) => normalize(a.name) === normalize(withoutTypeLabel(name)));
    const numberedSelection = accountNumberIn(name);
    const exact = numberedSelection ? selected.filter((a) => a.accountNumber === numberedSelection) : selected;
    if (exact.length === 1) return { status: 'resolved', customer: exact[0] };
    const customers = await this.cache.getOrSet(`customers|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () =>
      this.data.listCustomers(scope.custIds),
    );
    const n = normalize(name);
    const forms = spokenForms(name);
    let others: CustomerRecord[] | null = null;
    const unanswered = async (): Promise<CustomerRecord[]> => {
      const ids = scope.unansweredCustIds ?? [];
      if (ids.length === 0) return [];
      others ??= await this.cache.getOrSet(`unanswered|${scopeHash(scope)}`, CUSTOMER_LIST_TTL_MS, () => this.data.listCustomers(ids));
      return others;
    };

    const labelled = accountNumberIn(name);
    const number = labelled ?? accountNumberGiven(name);
    if (number) {
      const bareName = labelled ? normalize(withoutTypeLabel(name)) : '';
      const numbered = (cs: CustomerRecord[], matches: (value: string) => boolean): CustomerRecord[] =>
        cs.filter((c) => c.accountNumber && matches(c.accountNumber) && (bareName === '' || normalize(c.name) === bareName));
      const exact = (value: string): boolean => value === number;
      const mine = numbered(customers, exact);
      if (mine.length === 1) return resolved(mine[0]);
      const outside = await unanswered();
      const theirs = numbered(outside, exact);
      if (theirs.length === 1) return noFigures(theirs[0]);
      if (mine.length === 0 && theirs.length === 0 && /^\d+$/.test(number)) {
        const unpad = (value: string): string => value.replace(/^0+(?=\d)/, '');
        const value = unpad(number);
        const sameDigits = (candidate: string): boolean => /^\d+$/.test(candidate) && unpad(candidate) === value;
        const paddedMine = numbered(customers, sameDigits);
        const paddedTheirs = numbered(outside, sameDigits);
        const matches = [...paddedMine, ...paddedTheirs];
        if (matches.length > 1) return ambiguous(matches);
        if (paddedMine.length === 1) return resolved(paddedMine[0]);
        if (paddedTheirs.length === 1) return noFigures(paddedTheirs[0]);
      }
      // reps also type the internal id, which only counts once no account number in either book has matched
      const byId = labelled ? [] : customers.filter((c) => String(c.custId) === number);
      if (byId.length === 1) return resolved(byId[0]);
    }

    const nameKey = channel === 'voice' && !number ? spokenAccountNameKey(name) : null;
    const numberedName = (cs: CustomerRecord[]): CustomerRecord[] =>
      nameKey ? cs.filter((c) => spokenAccountNameKey(c.name) === nameKey) : [];
    if (nameKey) {
      const matches = [...numberedName(customers), ...numberedName(await unanswered())];
      if (matches.length > 1) return { ...ambiguous(matches, spokenAccountNameKey), ambiguousSpokenNumber: true };
    }

    // an exact name beats a partial one in either book, and another account's whole name beats the first word of this one's
    for (const step of [wholeName, heardWhole, byAlias, heardAlias, numberedName, partly, runTogether]) {
      const hit = step(customers, n, forms);
      if (hit.length === 1) return resolved(hit[0]);
      if (hit.length > 1) return ambiguous(hit);
      const theirs = step(await unanswered(), n, forms);
      if (theirs.length === 1) return noFigures(theirs[0]);
      if (theirs.length > 1) return ambiguous(theirs);
    }

    const bare = withoutTypeLabel(name);
    if (bare.length > 0 && bare !== name.trim()) return this.match(bare, scope, channel);

    if (channel === 'text') {
      const near = spelledNear(customers, name);
      if (near.length > 0) return ambiguous(near);
      const theirs = spelledNear(await unanswered(), name);
      if (theirs.length > 0) return ambiguous(theirs);
    }

    // typed text was never heard, so a sound-alike is a guess at a company the rep did not name, and no rescue
    if (channel !== 'voice') return { status: 'none' };

    // scored only against their own accounts so it can never reach for a stranger
    const sounded = rankHeard(name, customers, (c) => [c.name, ...c.aliases]);
    if (sounded.best) return resolved(sounded.best);
    if (sounded.tied.length > 0) return ambiguous(sounded.tied);
    return { status: 'none' };
  }
}

function wholeName(cs: CustomerRecord[], n: string, _forms: string[]): CustomerRecord[] {
  return cs.filter((c) => normalize(c.name) === n);
}

function byAlias(cs: CustomerRecord[], n: string, _forms: string[]): CustomerRecord[] {
  return cs.filter((c) => c.aliases.some((a) => normalize(a) === n));
}

function heardWhole(cs: CustomerRecord[], _n: string, forms: string[]): CustomerRecord[] {
  return cs.filter((c) => forms.includes(squash(c.name)));
}

function heardAlias(cs: CustomerRecord[], _n: string, forms: string[]): CustomerRecord[] {
  return cs.filter((c) => c.aliases.some((a) => forms.includes(squash(a))));
}

// a part starts on a word, and one word typed alone ends on one too, since "why" starts WHYTE while "solar heat" can stop inside a name cut at its length
function partly(cs: CustomerRecord[], n: string, _forms: string[]): CustomerRecord[] {
  const end = n.includes(' ') ? '' : ' ';
  const on = (name: string): boolean =>
    [normalize(name), normalize(name.replace(/[-/]/g, ' '))].some((s) => ` ${s} `.includes(` ${n}${end}`));
  return cs.filter((c) => on(c.name) || c.aliases.some(on));
}

// the first words of a name typed with no gap between them, as "3gals" for 3 GALS INDUSTRIAL, end on a word of the name and never inside one
function runTogether(cs: CustomerRecord[], n: string, _forms: string[]): CustomerRecord[] {
  const typed = n.replace(/ /g, '');
  if (typed.length < 4) return [];
  const starts = (name: string): boolean => {
    const own = normalize(name).split(' ').filter(Boolean);
    for (let k = 2; k <= own.length; k++) if (own.slice(0, k).join('') === typed) return true;
    return false;
  };
  return cs.filter((c) => starts(c.name) || c.aliases.some(starts));
}

// never the first letter, since SANDERS typed for a company outside the book is two from FLANDERS
function slips(length: number): number {
  return length < 6 ? 0 : length < 10 ? 1 : 2;
}

// a name the small model picks keeps the typed first word or a slip of it, since a stranger sharing only a first letter otherwise gets an offer
export function sameFirstWord(typed: string, name: string): boolean {
  const first = (s: string): string =>
    withoutAccents(s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(' ')[0];
  const a = first(typed);
  const b = first(name);
  if (!a || !b) return false;
  return a === b || (a[0] === b[0] && withinEdits(a, b, slips(Math.max(a.length, b.length))));
}

function spelledNear(cs: CustomerRecord[], typed: string): CustomerRecord[] {
  const words = normalize(typed).split(' ').filter(Boolean);
  const t = words.join('');
  const allowed = slips(t.length);
  if (allowed === 0) return [];
  const close = (name: string): boolean => {
    const own = normalize(name).split(' ').filter(Boolean);
    const whole = own.join('');
    const head = own.slice(0, words.length).join('');
    if (whole[0] !== t[0]) return false;
    return withinEdits(t, whole, allowed) || withinEdits(t, head, allowed);
  };
  return cs.filter((c) => close(c.name) || c.aliases.some(close));
}

const COMPANY_FORM = /(?: (?:inc|llc|llp|pllc|lp|ltd|co|corp|corporation|company|incorporated))+$/;

// the whole name is matched, since inside a sentence "marvel inc" is the tail of AMADA MARVEL INC and not MARTEL INC misspelled
function spelledWhole(cs: CustomerRecord[], typed: string): CustomerRecord[] {
  const t = squash(typed);
  const allowed = slips(t.length);
  if (allowed === 0) return [];
  const close = (name: string): boolean => {
    const n = normalize(name);
    return [n, n.replace(COMPANY_FORM, '')].some((f) => {
      const whole = f.replace(/ /g, '');
      return whole[0] === t[0] && withinEdits(t, whole, allowed);
    });
  };
  return cs.filter((c) => close(c.name) || c.aliases.some(close));
}

// a swapped pair of letters is one edit, so "soultions" is one from "solutions" and not two
function withinEdits(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      row.push(v);
      if (v < best) best = v;
    }
    if (best > max) return false;
    before = prev;
    prev = row;
  }
  return prev[b.length] <= max;
}

function resolved(c: CustomerRecord): ResolutionResult {
  return { status: 'resolved', customer: ref(c) };
}

function ref(c: CustomerRecord): CustomerRef {
  return { custId: c.custId, name: c.name, customerType: c.customerType, accountNumber: c.accountNumber ?? null };
}

function noFigures(c: CustomerRecord): ResolutionResult {
  return { status: 'no_figures', customer: ref(c) };
}

function ambiguous(cs: CustomerRecord[], nameKey: (name: string) => string | null = normalize): ResolutionResult {
  return { status: 'ambiguous', totalMatches: cs.length, candidates: candidatesOf(cs.slice(0, CLARIFY_MAX), nameKey) };
}

function candidatesOf(shown: CustomerRecord[], nameKey: (name: string) => string | null = normalize): ResolutionCandidate[] {
  const named = (c: CustomerRecord): number => shown.filter((o) => nameKey(o.name) === nameKey(c.name)).length;
  // two options of one name and one type read identically, so a shared name carries its account number and the pick can say which
  return shown.map((c) => ({
    custId: c.custId,
    name: c.name,
    label:
      named(c) > 1 && c.accountNumber
        ? [shownCustomerType(c.customerType), `account ${c.accountNumber}`].filter(Boolean).join(', ')
        : (shownCustomerType(c.customerType) ?? 'account'),
  }));
}

// a name several accounts share answers nothing, since taking the last one listed would answer about the wrong account
function uniqueNames(customers: readonly CustomerRecord[]): Map<string, CustomerRecord> {
  const byName = new Map<string, CustomerRecord | null>();
  for (const c of customers) {
    const key = normalize(c.name);
    byName.set(key, byName.has(key) ? null : c);
  }
  return new Map([...byName].filter((e): e is [string, CustomerRecord] => e[1] !== null));
}
