import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksWhatYouCanDo, asksWhoYouAre, CAPABILITIES_ANSWER, CAPABILITIES_SPOKEN, IDENTITY_ANSWER, spokenFrom } from '@nudge/shared';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const scope = scopeFromToken('dana');
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
// 150 words is about 60 seconds of speech, the spoken cap
const SPOKEN_CAP_WORDS = 150;

describe('asked to introduce itself, Nudge answers in the owner introduction', () => {
  it.each([
    'introduce yourself',
    'Can you introduce yourself?',
    'please introduce yourself',
    'tell me about yourself',
    'Tell me a bit about yourself',
    'who are you',
  ])('answers "%s" with the introduction and no model or tool', async (asked) => {
    const r = await pipeline().run('intro', scope, asked, randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBeNull();
    expect(r.answer?.written).toBe(IDENTITY_ANSWER);
    expect(r.spans.some((s) => s.stage === 'tool' || s.stage === 'answer_gen')).toBe(false);
  });

  it('opens and closes on the owner wording', () => {
    expect(IDENTITY_ANSWER.startsWith("Hi, I'm NUDGE, the Data Whisperer from IDEA.")).toBe(true);
    expect(IDENTITY_ANSWER).toContain("I analyze your customers' sales history");
    expect(IDENTITY_ANSWER.endsWith('A little NUDGE makes a big difference!')).toBe(true);
  });

  it('fits the spoken cap and is what voice says', () => {
    expect(words(spokenFrom(IDENTITY_ANSWER))).toBeLessThanOrEqual(SPOKEN_CAP_WORDS);
    expect(buildRealtimeInstructions('en')).toContain(spokenFrom(IDENTITY_ANSWER));
    expect(buildRealtimeInstructions('en')).toContain('or to introduce yourself');
  });

  it.each(['introduce yourself to my customer Charter Steel', 'tell me about my accounts'])('leaves "%s" to the classifier', (asked) => {
    expect(asksWhoYouAre(asked)).toBe(false);
  });
});

describe('asked how to use it, Nudge answers in the owner guide', () => {
  it('reads "How do I use you Nudge?" as the question', () => {
    expect(asksWhatYouCanDo('How do I use you Nudge?')).toBe(true);
  });

  it('answers it typed with the whole guide on screen and the short cut spoken', async () => {
    const r = await pipeline().run('how-to', scope, 'How do I use you Nudge?', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBeNull();
    expect(r.answer?.written).toBe(CAPABILITIES_ANSWER);
    expect(r.answer?.spoken).toBe(CAPABILITIES_SPOKEN);
  });

  it('opens and closes on the owner wording, spelled right', () => {
    expect(CAPABILITIES_ANSWER.startsWith('Using me is easy.')).toBe(true);
    expect(CAPABILITIES_ANSWER.endsWith("I'm here to help you be successful!")).toBe(true);
    expect(CAPABILITIES_ANSWER).not.toContain('sucessful');
  });

  it('speaks only sentences of the guide, within the spoken cap', () => {
    const guide = spokenFrom(CAPABILITIES_ANSWER);
    const sentences = CAPABILITIES_SPOKEN.match(/[^.?!]+[.?!]+"?/g) ?? [];
    expect(sentences.length).toBeGreaterThan(5);
    for (const s of sentences) expect(guide, s).toContain(s.trim());
    expect(words(CAPABILITIES_SPOKEN)).toBeLessThanOrEqual(SPOKEN_CAP_WORDS);
    expect(buildRealtimeInstructions('en')).toContain(CAPABILITIES_SPOKEN);
  });
});
