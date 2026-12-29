import { describe, it, expect } from 'vitest';
import { GRAIN_NOTE_VARIANTS, grainNoteOpenings, monthlyGrainNote } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a period finer than their months is said in fixed words, the next wording each time in a session, so asking twice is not heard twice word for word

const ASKED = "What were Williams Collective's sales last week?";
// the same question not asked for again is asked about before it is answered, so each repeat says again
const AGAIN = "What were Williams Collective's sales last week again?";

function noteIn(written: string): string {
  const line = written.split('\n').find((l) => grainNoteOpenings('last week').some((o) => l.includes(o)));
  return line ?? '';
}

describe('the note for a period finer than a month', () => {
  it('takes the next wording each time it is said in a session, and starts again in a new one', async () => {
    const p = pipeline();
    const said: string[] = [];
    for (let i = 0; i < GRAIN_NOTE_VARIANTS + 1; i += 1) {
      const r = await p.run('s1', scopeFromToken('dana'), i === 0 ? ASKED : AGAIN, `c${i}`);
      said.push(noteIn(r.answer?.written ?? ''));
    }
    expect(said.every((s) => s.length > 0)).toBe(true);
    expect(new Set(said.slice(0, GRAIN_NOTE_VARIANTS)).size).toBe(GRAIN_NOTE_VARIANTS);
    expect(said[GRAIN_NOTE_VARIANTS]).toBe(said[0]);
    const fresh = await p.run('s2', scopeFromToken('dana'), ASKED, 'c9');
    expect(noteIn(fresh.answer?.written ?? '')).toBe(said[0]);
  });

  it('says the same thing in every wording: what cannot be broken out, then the month it is', () => {
    for (let v = 0; v < GRAIN_NOTE_VARIANTS; v += 1) {
      const note = monthlyGrainNote('last week', 'June 2025', false, v);
      expect(note).toContain('last week');
      expect(note.endsWith('This is June 2025.')).toBe(true);
    }
  });
});
