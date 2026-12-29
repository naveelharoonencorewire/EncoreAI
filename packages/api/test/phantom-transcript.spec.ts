import { describe, expect, it } from 'vitest';
import { isPhantomTranscript } from '@nudge/shared';

describe('a recogniser filling silence is not the rep talking', () => {
  it('drops the stock phrases it produces out of nothing', () => {
    // what a recogniser produces over a silent minute of research, attributed to a rep who said none of it
    for (const said of ['You', 'you', 'Thank you.', 'thank you', 'Thanks.', 'Thank you for watching.', '...', '.', '   ']) {
      expect(isPhantomTranscript(said)).toBe(true);
    }
  });

  it('keeps every short word that means something', () => {
    // a plain yes picks up the offer of the rest of a compound answer, so dropping these would lose a real turn
    for (const said of ['yes', 'Yes.', 'no', 'More', 'more', 'okay', 'yeah', 'stop', 'next', 'Hatco']) {
      expect(isPhantomTranscript(said)).toBe(false);
    }
  });

  it('keeps a real sentence that happens to open with thanks', () => {
    expect(isPhantomTranscript('Thank you, what about Hatco?')).toBe(false);
    expect(isPhantomTranscript('thanks, read me the rest')).toBe(false);
  });

  it('matches the whole utterance rather than looking inside one', () => {
    expect(isPhantomTranscript('Did you thank you?')).toBe(false);
    expect(isPhantomTranscript('who works at Mercury Marine')).toBe(false);
  });
});
