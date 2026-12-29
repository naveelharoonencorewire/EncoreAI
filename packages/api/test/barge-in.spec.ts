import { describe, it, expect } from 'vitest';
import { isStopCommand, looksLikeEcho } from '@nudge/shared';

describe('stop commands', () => {
  it('recognises the ways a rep tells Nudge to shut up', () => {
    for (const s of ['stop', 'Stop!', 'stop it', 'wait', 'hold on', 'enough', "that's enough", 'shut up', 'pause', 'be quiet']) {
      expect(isStopCommand(s), s).toBe(true);
    }
  });

  it('tolerates the polite and the addressed forms', () => {
    for (const s of ['Nudge, stop', 'ok stop', 'stop please', 'alright stop now']) {
      expect(isStopCommand(s), s).toBe(true);
    }
  });

  it('does not swallow real questions', () => {
    for (const s of [
      'what about pricing',
      'stop me if this is wrong, how is Williams doing?',
      'how is Hollis Partners doing',
      'brief me on Williams Collective',
    ]) {
      expect(isStopCommand(s), s).toBe(false);
    }
  });
});

describe('self-echo detection (the mic hearing Nudge)', () => {
  const spoken =
    'Williams Collective. Sales of Power Generation were $3,641 in the most recent quarter. Previous quarters averaged $23,709.';

  it('spots Nudge hearing its own voice back', () => {
    // recognition writes numbers out long-hand, so the words are what line up
    const heard = 'sales of power generation were three thousand six hundred forty one in the most recent quarter';
    expect(looksLikeEcho(heard, spoken)).toBe(true);
  });

  it('does not mistake a barked stop for an echo', () => {
    expect(looksLikeEcho('stop', spoken)).toBe(false);
    expect(looksLikeEcho('stop it', spoken)).toBe(false);
  });

  it('lets a genuine new question through', () => {
    expect(looksLikeEcho('what about their pricing', spoken)).toBe(false);
    expect(looksLikeEcho('how is Hollis Partners doing', spoken)).toBe(false);
  });

  it('is inert when nothing is being spoken', () => {
    expect(looksLikeEcho('anything at all', null)).toBe(false);
    expect(looksLikeEcho('', spoken)).toBe(false);
  });
});
