import { describe, it, expect } from 'vitest';
import { tallyTurns } from '../src/common/turn-tally';

const at = (s: number): string => `2026-10-08T15:00:${String(s).padStart(2, '0')}.000Z`;

describe('the share of spoken requests no tool served', () => {
  it('counts the answer after a tool call as that tool, even when the words landed on it', () => {
    const t = tallyTurns([
      { at: at(1), sessionId: 'a', heard: false, toolCalls: 1, spoke: false },
      // the rep's words were transcribed after the lookup finished, so they ride on the answer
      { at: at(2), sessionId: 'a', heard: true, toolCalls: 0, spoke: true },
    ]);
    expect(t).toEqual({ toolTurns: 1, toolAnswers: 1, withoutTool: 0, rate: 0 });
  });

  it('counts a spoken turn with no tool call before it as answered from the model alone', () => {
    const t = tallyTurns([
      { at: at(1), sessionId: 'a', heard: true, toolCalls: 1, spoke: false },
      { at: at(2), sessionId: 'a', heard: false, toolCalls: 0, spoke: true },
      { at: at(3), sessionId: 'a', heard: true, toolCalls: 0, spoke: true },
      { at: at(4), sessionId: 'b', heard: true, toolCalls: 0, spoke: true },
      // a turn that said nothing and called nothing is a silence, not a request answered
      { at: at(5), sessionId: 'b', heard: true, toolCalls: 0, spoke: false },
    ]);
    expect(t).toEqual({ toolTurns: 1, toolAnswers: 1, withoutTool: 2, rate: 2 / 3 });
  });

  it('reads each session in its own order, whatever order the lines arrived in', () => {
    const t = tallyTurns([
      { at: at(2), sessionId: 'a', heard: true, toolCalls: 0, spoke: true },
      { at: at(1), sessionId: 'a', heard: false, toolCalls: 2, spoke: false },
    ]);
    expect(t.withoutTool).toBe(0);
    expect(t.toolAnswers).toBe(1);
  });

  it('has no rate before there is a request', () => {
    expect(tallyTurns([]).rate).toBeNull();
  });
});
