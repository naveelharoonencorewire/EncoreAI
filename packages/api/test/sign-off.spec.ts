import { describe, it, expect } from 'vitest';
import { asksHowYouAre, asksToStart, asksToStop, GREETING, PLEASANTRY, saysHello, SIGN_OFF } from '@nudge/shared';

// a sign-off answered with the refusal boilerplate is a rebuff as the last thing said

describe('a rep winding up is not asking for something unsupported', () => {
  it('knows the ways a rep signs off', () => {
    for (const said of ['Okay, exit nudge mode.', 'that is all for now', 'we are done thanks', 'exit', "that's everything, thanks"]) {
      expect(asksToStop(said), said).toBe(true);
    }
  });

  it('does not read an ordinary question as signing off', () => {
    for (const said of ['what are their top items', 'are we done with the enclosures line', 'what should I lead with']) {
      expect(asksToStop(said), said).toBe(false);
    }
  });

  it('takes closing words after the stop word as signing off too', () => {
    for (const said of ['stop talking please', 'okay stop, thanks', "stop, that's all", 'that is all for today thank you', 'end session']) {
      expect(asksToStop(said), said).toBe(true);
    }
  });

  // a rep cutting into an answer says stop and then asks, often with no question mark in the transcript
  it('reads a question after the stop word as the question', () => {
    for (const said of [
      'Stop Can you tell me the biggest opportunity for uh First Gen Realty',
      'Stop. What did Adkins buy last month',
      'end of month sales for Adkins',
      "that's it for the Greenheck questions, what about Hatco",
    ]) {
      expect(asksToStop(said), said).toBe(false);
    }
  });

  it('says something a rep would not mind hearing last', () => {
    expect(SIGN_OFF).not.toContain('only help');
    expect(SIGN_OFF.length).toBeLessThan(120);
  });
});

// the same at the other end, where an opener must not get "I can only help with your accounts"
describe('a rep settling in is not asking for something unsupported either', () => {
  it('knows the ways a rep opens', () => {
    for (const said of ["All right, let's go on to nudge mode.", 'ok lets get started', 'right, nudge mode', 'start']) {
      expect(asksToStart(said), said).toBe(true);
    }
  });

  it('does not read a real question as an opener', () => {
    for (const said of ['what should I lead with', 'start with their biggest group', 'how are their orders']) {
      expect(asksToStart(said), said).toBe(false);
    }
  });

  it('takes the name on its own as an opener', () => {
    for (const said of ['ok nudge', "let's start nudge", 'nudge']) {
      expect(asksToStart(said), said).toBe(true);
    }
  });

  it('opens by saying what it can do rather than what it cannot', () => {
    expect(GREETING).not.toContain('only help');
    expect(GREETING.length).toBeLessThan(120);
  });
});

// a hello is answered with a hello, not the product blurb nor the refusal
describe('a rep saying hello', () => {
  it('knows the ways a rep says it', () => {
    for (const said of ['Hello nudge', 'hello nudge', 'Hello Nudge!', 'hi', 'hey there', 'Good morning, Nudge.', 'Nudge, hello', 'hiya']) {
      expect(saysHello(said), said).toBe(true);
    }
  });

  it('leaves a question that opens with hello to be answered', () => {
    for (const said of [
      'hello nudge, what is data whispers?',
      'hi, give me a briefing on Greenheck',
      'good morning, what should I lead with',
      'hello kitty',
    ]) {
      expect(saysHello(said), said).toBe(false);
    }
  });

  it('answers a hello as an opener, with the welcome and the starter questions', () => {
    for (const said of ['hi', 'Hello, Nudge!', 'good evening nudge', 'hiya']) expect(asksToStart(said), said).toBe(true);
  });
});

// a pleasantry addressed to Nudge must not draw "Which customer would you like me to look at?" by being read as a question about an account
describe('a rep being polite is not asking about an account', () => {
  it('knows the ways a rep asks after it', () => {
    for (const said of [
      'How are you doing today?',
      'how are you',
      "how's it going",
      'you alright?',
      'how are things',
      'how do you do',
      'hi nudge, how are you',
    ]) {
      expect(asksHowYouAre(said), said).toBe(true);
    }
  });

  // the whole danger, since the same words about an account are the commonest question the product answers
  it('does not read a question about an account as a pleasantry', () => {
    for (const said of [
      'how are they doing',
      'how are their orders looking',
      'how are my accounts doing',
      'how is Greenheck doing',
      'how are you doing on the Greenheck account',
    ]) {
      expect(asksHowYouAre(said), said).toBe(false);
    }
  });

  it('answers it rather than asking which customer', () => {
    expect(PLEASANTRY).not.toContain('Which customer');
    expect(PLEASANTRY).not.toContain('only help');
    expect(PLEASANTRY.length).toBeLessThan(120);
  });
});
