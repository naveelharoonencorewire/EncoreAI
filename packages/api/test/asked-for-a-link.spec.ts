import { describe, it, expect } from 'vitest';
import { asksForLink, linkAnswer } from '@nudge/shared';
import type { SourceLink } from '@nudge/shared';

// a rep can ask for a link one turn after an answer that named its source, and their framework forbids refusing one

const SOURCES: SourceLink[] = [
  { name: 'Lutron', url: 'https://www.lutron.com/quantum' },
  { name: 'Lutron Vive', url: 'https://www.lutron.com/vive' },
];

describe('a rep asking for a link gets the one just used', () => {
  it('knows the ways a rep asks', () => {
    for (const asked of [
      'Could you provide me with a link where I could learn more about this?',
      'can you send me the link',
      'where can I read more',
      'have you got a source for that',
      'send me a link',
    ]) {
      expect(asksForLink(asked), asked).toBe(true);
    }
  });

  it('does not read an ordinary question as asking for one', () => {
    for (const asked of ['what are their top items', 'how is that account doing', 'what is the warranty on that']) {
      expect(asksForLink(asked), asked).toBe(false);
    }
  });

  it('names each source and gives its address', () => {
    const said = linkAnswer(SOURCES);
    expect(said).toContain('lutron.com/quantum');
    expect(said).toContain('Lutron');
  });

  it('says plainly when the last answer rested on nothing published', () => {
    expect(linkAnswer([])).toContain('no published source');
  });
});
