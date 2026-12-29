import { describe, expect, it } from 'vitest';
import { TOOLS } from '@nudge/shared';
import { VOICE_CASES } from '../eval/voice-cases';

// the quick set runs before every deploy, so a tool no quick case calls can break on voice and ship
describe('the quick voice set', () => {
  it('has a case that must call each of the sixteen tools', () => {
    const called = new Set<string>();
    for (const c of VOICE_CASES.filter((v) => v.tier === 'quick')) {
      for (const t of c.expect?.tools ?? []) called.add(t);
      for (const turn of c.turns) if (typeof turn !== 'string') for (const t of turn.expect?.tools ?? []) called.add(t);
    }
    expect(TOOLS.filter((t) => !called.has(t))).toEqual([]);
  });
});
