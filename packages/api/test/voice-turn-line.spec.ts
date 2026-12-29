import { describe, it, expect } from 'vitest';
import type { RealtimeTurnReport } from '@nudge/shared';
import { turnLine } from '../src/common/diagnostics.log';

function turn(over: Partial<RealtimeTurnReport>): RealtimeTurnReport {
  return {
    turnId: 't1',
    sessionId: 's1',
    model: 'gpt-realtime-2.1',
    startedAt: 1_000,
    endedAt: 2_000,
    status: 'completed',
    failure: null,
    heard: 'what were their sales last year',
    said: 'They were up on the year.',
    toolCalls: [],
    usage: null,
    firstTextMs: 100,
    firstAudioMs: 120,
    textDeltas: 4,
    audioDeltas: 9,
    rateLimits: [],
    ...over,
  };
}

describe('each spoken turn is logged as counts', () => {
  it('says whether the rep spoke, which tools were called and whether the model spoke, with no words in it', () => {
    const line = turnLine(turn({}), 'u-marcus', '2026-10-08T15:00:00.000Z');
    expect(line.scope).toBe('turn');
    expect(line.sessionId).toBe('s1');
    expect(line.data).toEqual({
      turnId: 't1',
      exchangeId: undefined,
      purpose: 'conversation',
      model: 'gpt-realtime-2.1',
      usage: null,
      heard: true,
      toolCalls: 0,
      tools: [],
      spoke: true,
      status: 'completed',
    });
    const text = JSON.stringify(line);
    expect(text).not.toContain('sales last year');
    expect(text).not.toContain('up on the year');
  });

  it('names the tools a turn called and marks a turn that said nothing', () => {
    const called = turnLine(
      turn({ heard: null, textDeltas: 0, audioDeltas: 0, toolCalls: [{ callId: 'c1', name: 'GetRevenueSummary' }] }),
      'u-marcus',
      'x',
    );
    expect(called.data).toMatchObject({
      turnId: 't1',
      model: 'gpt-realtime-2.1',
      usage: null,
      heard: false,
      toolCalls: 1,
      tools: ['GetRevenueSummary'],
      spoke: false,
      status: 'completed',
    });
  });
});
