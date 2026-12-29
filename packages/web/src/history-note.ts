import type { ThreadsElsewhere, UserEntity } from '@nudge/shared';

// the list holds one distributor at a time, so a rep who switches is told where the rest are and never meets an empty list without a word
export function elsewhereNote(counts: readonly ThreadsElsewhere[], others: readonly UserEntity[]): string | null {
  const named = counts
    .map((c) => ({ name: others.find((e) => e.id === c.entityId)?.name ?? null, n: c.conversations }))
    .filter((c): c is { name: string; n: number } => c.name !== null && c.n > 0);
  if (named.length === 0) return null;
  const parts = named.map((c, i) =>
    i === 0 ? `${c.n} ${c.n === 1 ? 'conversation' : 'conversations'} at ${c.name}` : `${c.n} at ${c.name}`,
  );
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `You also have ${list}. Switch distributor below to see ${named.length === 1 && named[0].n === 1 ? 'it' : 'them'}.`;
}
