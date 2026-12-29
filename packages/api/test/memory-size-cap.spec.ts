import { describe, it, expect } from 'vitest';
import { MEMORY_MAX_BYTES, memoryLines, withTurnNote } from '@nudge/shared';
import type { ConversationState } from '@nudge/shared';

// what the router reads of the conversation has a byte cap, so wide characters or a long session cost no more per turn

const bytes = (lines: string[]): number => new TextEncoder().encode(lines.join('\n')).length;

function session(asked: (i: number) => string, note: string): ConversationState {
  const state = { turnNotes: [], memoryNote: { text: note, turn: 1, custId: null } } as unknown as ConversationState;
  for (let i = 1; i <= 8; i++) {
    withTurnNote(state, {
      turn: i,
      asked: asked(i),
      got: `a briefing on the account in play, its revenue opportunities and the groups it buys, turn ${i}`,
      custId: null,
      account: null,
      said: 'x'.repeat(600),
    });
  }
  return state;
}

const englishNote = Array.from(
  { length: 13 },
  () => 'The rep is working through the margin and the groups this account stopped buying.',
).join(' ');

describe('the routing memory', () => {
  it('keeps six full-length English turns and the note whole', () => {
    const state = session((i) => `question ${i} ${'about their margin and the groups they stopped buying '.repeat(5)}`, englishNote);
    const lines = memoryLines(state);
    expect(bytes(lines)).toBeLessThanOrEqual(MEMORY_MAX_BYTES);
    expect(lines.filter((l) => l.startsWith('Rep: '))).toHaveLength(6);
    expect(lines[0]).toContain('Background');
  });

  it('cuts wide characters to the cap, oldest turn first and the turn just before kept', () => {
    const state = session((i) => `質問${i} ${'売上と粗利について教えてください'.repeat(20)}`, '背景'.repeat(400));
    const lines = memoryLines(state);
    expect(bytes(lines)).toBeLessThanOrEqual(MEMORY_MAX_BYTES);
    const asked = lines.filter((l) => l.startsWith('Rep: '));
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.length).toBeLessThan(6);
    expect(asked.at(-1)).toContain('質問8');
    expect(lines.at(-1)).toMatch(/^Nudge: .*turn 8$/);
  });
});
