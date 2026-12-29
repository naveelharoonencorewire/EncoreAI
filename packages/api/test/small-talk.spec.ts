import { describe, it, expect } from 'vitest';
import { GLAD_TO_HEAR, OUTSIDE_SCOPE, PLEASANTRY, pleasantryFor, SORRY_TO_HEAR, THANKED } from '@nudge/shared';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// small talk gets a polite word and a turn back to the work: never the out of scope refusal, and never a long chat

const scope = scopeFromToken('dana');

describe('small talk', () => {
  it('answers being asked how it is, however the rep puts it', () => {
    for (const said of [
      "How's your day nudge?",
      'how is your day going',
      "Hey Nudge, how's your morning been?",
      'how was your weekend',
      'having a good day?',
      'are you ok?',
      'how are you',
    ]) {
      expect(pleasantryFor(said), said).toBe(PLEASANTRY);
    }
  });

  it('answers the rep saying how they are', () => {
    for (const said of [
      'My day is great',
      "I'm good",
      'doing well thanks',
      "I'm great, thanks",
      'pretty good thanks',
      "it's been a good day",
    ]) {
      expect(pleasantryFor(said), said).toBe(GLAD_TO_HEAR);
    }
    for (const said of ['not great', "I'm not great", 'my day has been awful', "I've been better... could be better"]) {
      expect(pleasantryFor(said), said).toBe(said === 'not great' ? null : SORRY_TO_HEAR);
    }
    expect(pleasantryFor("it's been a long day")).toBe('How can I help?');
  });

  it('answers the rep asking back as being asked', () => {
    for (const said of ["I'm good, you?", 'Not bad, how about you?', 'good thanks and you', 'Great thanks, yourself?']) {
      expect(pleasantryFor(said), said).toBe(PLEASANTRY);
    }
  });

  // the whole danger, since the same words about an account or a list are what the product answers
  it('leaves anything about the work alone', () => {
    for (const said of [
      "I'm after lighting for Greenheck",
      "I'm fine with those numbers",
      "they're doing great",
      'my accounts are good',
      "how's my day looking",
      "I'm looking at Williams Collective",
      'good',
      'how is Greenheck doing',
      'how are their orders looking',
    ]) {
      expect(pleasantryFor(said), said).toBeNull();
    }
  });

  it('keeps the replies short and on the work', () => {
    for (const reply of [PLEASANTRY, GLAD_TO_HEAR, SORRY_TO_HEAR]) {
      expect(reply).toMatch(/How can I help\?$/);
      expect(reply.length).toBeLessThan(60);
    }
  });

  it('answers a typed pair with no refusal and no trade badge', async () => {
    const p = pipeline();
    const asked = await p.run('st1', scope, "How's your day nudge?", 'c1');
    expect(asked.answer?.written).toBe(PLEASANTRY);
    const told = await p.run('st1', scope, 'My day is great', 'c2');
    expect(told.answer?.written).toBe(GLAD_TO_HEAR);
    expect(told.answer?.written).not.toContain(OUTSIDE_SCOPE);
    expect(told.llmCalls).toEqual([]);
  });

  it('answers a bare thanks with a welcome, and leaves a yes or a no said with thanks to the question it answers', () => {
    for (const said of [
      'thanks',
      'Thanks!',
      'thank you',
      'cheers',
      'great, thanks',
      'ok thanks',
      'thanks a lot',
      'much appreciated',
      'perfect thank you',
    ])
      expect(pleasantryFor(said), said).toBe(THANKED);
    for (const said of ['yes thanks', 'no thanks', 'thanks, now brief me on Williams Collective', 'yeah please'])
      expect(pleasantryFor(said), said).toBeNull();
  });

  it('answers thanks after a briefing without the refusal and without a model', async () => {
    const p = pipeline();
    await p.run('st2', scope, 'brief me on Williams Collective', 'c1');
    const r = await p.run('st2', scope, 'thanks', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toBe(THANKED);
    expect(r.llmCalls).toEqual([]);
  });

  it('tells the spoken model the same words', () => {
    const said = buildRealtimeInstructions('English');
    for (const reply of [PLEASANTRY, GLAD_TO_HEAR, SORRY_TO_HEAR]) expect(said).toContain(reply);
  });
});
