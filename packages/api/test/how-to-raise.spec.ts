import { describe, it, expect } from 'vitest';
import { asksHowToRaise, callPrepBrief, HOW_TO_NOTE } from '@nudge/shared';
import type { CallPrepDraft } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { CallPrepInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked how to raise a figure at an account, the answer leads with steps resting on its whispers, without repeating where the figure stands

describe('a question of how to raise a figure is read from the words', () => {
  it('reads how to raise, grow or improve, and leaves how to sell and how to recover alone', () => {
    for (const asked of [
      'How would I increase GP?',
      'okay, but How would I increase their GP?',
      'how can we grow their sales',
      'How do I improve their margin?',
      'how could I go about raising their gross profit',
      'how do I win back the lighting sales',
    ])
      expect(asksHowToRaise(asked), asked).toBe(true);
    for (const asked of [
      'How do I sell a VFD to them?',
      'What would the financial plan be for how to recover that investment?',
      'how is their GP doing',
      'How much did they buy last year?',
    ])
      expect(asksHowToRaise(asked), asked).toBe(false);
  });

  it('lets the writer draw on general sales practice only when how was asked', () => {
    expect(callPrepBrief(['a fact'], true)).toContain('general distributor sales practice');
    expect(callPrepBrief(['a fact'])).not.toContain('general distributor sales practice');
  });
});

describe('how to raise a figure at the account in play', () => {
  class Recording extends FakeLlmProvider {
    asked: CallPrepInput[] = [];
    override async callPrep(input: CallPrepInput): Promise<CallPrepDraft> {
      this.asked.push(input);
      return super.callPrep(input);
    }
  }

  it('answers with steps first, the lines they rest on under them, and says which part is a suggestion', async () => {
    const llm = new Recording();
    const p = pipeline({ answerLlm: llm });
    await p.run('how', scopeFromToken('dana'), 'Tell me about Williams Collective', 'c1');
    const r = await p.run('how', scopeFromToken('dana'), 'How would I increase their margin?', 'c2');
    const w = r.answer?.written ?? '';
    expect(r.tool).toBe('GetWhispersByCategory');
    expect(w).toContain('### Steps');
    expect(w.indexOf('### Steps')).toBeLessThan(w.indexOf('### From their data'));
    expect(w).toContain(HOW_TO_NOTE);
    expect(llm.asked.at(-1)?.how).toBe(true);
    expect(r.answer?.spoken).toMatch(/here's how/);
  });

  it('drops a step that brings a figure of its own', async () => {
    class Inventing extends FakeLlmProvider {
      override async callPrep(input: CallPrepInput): Promise<CallPrepDraft> {
        const d = await super.callPrep(input);
        return { questions: d.questions, actions: ['Raise every price by 12% next week.', ...d.actions] };
      }
    }
    const p = pipeline({ answerLlm: new Inventing() });
    await p.run('how', scopeFromToken('dana'), 'Tell me about Williams Collective', 'c1');
    const r = await p.run('how', scopeFromToken('dana'), 'How would I increase their margin?', 'c2');
    expect(r.answer?.written).not.toContain('12%');
    expect(r.answer?.written).toContain('### Steps');
  });
});
