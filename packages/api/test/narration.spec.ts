import { describe, expect, it } from 'vitest';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';

// a rule quoting the phrasings it bans gets them handed back almost word for word, so every lookup ends up announced

const spoken = buildRealtimeInstructions('en');

describe('a lookup is never announced', () => {
  it('says what the turn opens on rather than what it must not open on', () => {
    expect(spoken).toContain('call it as the very first thing you do, with no words before it');
    expect(spoken).toContain('Example of a turn done right');
  });

  // "let the tool run underneath that first sentence" asks for a sentence before any finding exists, so turns open on an announcement
  it('never asks for a sentence before the result is back', () => {
    expect(spoken).not.toContain('underneath that first sentence');
  });

  it('quotes none of the banned phrasings, since quoting them is what plants them', () => {
    for (const said of ['let me check that', 'let me pull that up', 'give me a moment']) {
      expect(spoken.toLowerCase(), said).not.toContain(said);
    }
  });

  it('still rules out the commentary after the fact', () => {
    expect(spoken).toContain('rather than what you are doing, what you just did, or which tool did it');
  });

  it('carries no exception for any tool, since an exception is what the model generalised from', () => {
    expect(spoken).not.toContain('earns a wait');
    expect(spoken).not.toContain('about to call');
  });

  it('leaves the research rules themselves alone', () => {
    // the routing rules stay, and losing them would put research back to being asked for twice
    expect(spoken).toContain('NEVER say you cannot access news');
    expect(spoken).toContain('NEVER ask the rep what kind of research they want');
  });
});
