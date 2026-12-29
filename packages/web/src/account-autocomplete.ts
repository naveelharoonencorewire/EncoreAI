import type { AccountMention, AccountSuggestion } from '@nudge/shared';

export interface AccountQuery {
  start: number;
  end: number;
  query: string;
}

export function accountQuery(text: string, caret: number, mentions: readonly AccountMention[]): AccountQuery | null {
  if (mentions.some((m) => caret > m.start && caret <= m.end)) return null;
  // never autocompletes in the middle of a word or inside an email address
  if (/[\p{L}\p{N}]/u.test(text[caret] ?? '')) return null;
  // only an @ opens suggestions, so ordinary words in a question never do
  const typed = /(?:^|[\s(])@([^@\n,;!?]{0,80})$/u.exec(text.slice(0, caret));
  return typed ? { start: caret - typed[1].length - 1, end: caret, query: typed[1].trim() } : null;
}

export function updateMentions(previous: string, next: string, mentions: readonly AccountMention[]): AccountMention[] {
  let start = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++;
  let oldEnd = previous.length;
  let newEnd = next.length;
  while (oldEnd > start && newEnd > start && previous[oldEnd - 1] === next[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const shift = newEnd - oldEnd;
  const updated = mentions.flatMap((m) => {
    if (m.end <= start) return [{ ...m }];
    if (m.start >= oldEnd) return [{ ...m, start: m.start + shift, end: m.end + shift }];
    return [];
  });
  return updated.filter((m) => !/[\p{L}\p{N}]/u.test(next[m.start - 1] ?? '') && !/[\p{L}\p{N}]/u.test(next[m.end] ?? ''));
}

export function insertAccount(text: string, query: AccountQuery, account: AccountSuggestion, mentions: readonly AccountMention[]) {
  const { start } = query;
  const suffix = text.slice(query.end);
  const gap = suffix.length === 0 || !/^[\s.,?!;:)]/.test(suffix) ? ' ' : '';
  const next = text.slice(0, start) + account.name + gap + suffix;
  const kept = updateMentions(text, next, mentions).filter((m) => m.end <= start || m.start >= start + account.name.length);
  const selected = [...kept, { custId: account.custId, start, end: start + account.name.length }].sort((a, b) => a.start - b.start);
  return { text: next, caret: start + account.name.length + gap.length, mentions: selected };
}
