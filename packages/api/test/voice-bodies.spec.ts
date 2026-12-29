import { describe, it, expect, vi } from 'vitest';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { RealtimeToolCallResult } from '@nudge/shared';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { VOICE_TEXT_MAX, usageManifestBody } from '../src/realtime/voice-bodies';
import { SpokenLedger } from '../src/realtime/spoken-ledger';
import { VoiceSessionTracker } from '../src/realtime/voice-session.tracker';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { scopeFromToken } from '../src/auth/permission';
import type { RealtimeBroker } from '../src/realtime/realtime.broker';
import type { RealtimeService } from '../src/realtime/realtime.service';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import type { DiagnosticsLog } from '../src/common/diagnostics.log';

// the voice routes take whatever the browser sends, so a body of the wrong shape is refused as the caller's fault rather than failing inside as a 500

const RESULT: RealtimeToolCallResult = {
  callId: 'k1',
  ok: true,
  outcome: 'answered',
  spoken: 'Sales were $600,000.',
  written: 'Sales were $600,000.',
  figures: ['Sales: $600,000'],
  asOf: null,
  refused: false,
};

function build() {
  const noted = vi.fn(() => false);
  const ran = vi.fn(async () => ({ result: RESULT, spans: [], custId: null }));
  const appended = vi.fn();
  const turned = vi.fn(() => null);
  const ended = vi.fn(async () => {});
  const c = new RealtimeController(
    {
      createSession: async () => ({ sessionId: 'S1', mode: 'fake', config: { tools: [], voice: null, language: null } }),
    } as unknown as RealtimeBroker,
    { noteUtterance: noted, forgetSession: () => {}, executeToolCall: ran } as unknown as RealtimeService,
    {
      recordBackgroundUsage: () => {},
      startRealtimeSession: () => {},
      endRealtimeSession: ended,
      record: () => {},
      recordVoiceTurn: turned,
    } as unknown as TelemetryService,
    { append: () => {} } as unknown as TranscriptLog,
    new SpokenLedger(),
    new VoiceSessionTracker({ record: () => {} }),
    new GroundingMonitor(),
    { append: appended } as unknown as DiagnosticsLog,
  );
  return { c, noted, ran, appended, turned, ended };
}

const dana = scopeFromToken('dana');

describe('the final provider receipt manifest', () => {
  it('acknowledges final receipts only after the session export is saved', async () => {
    const { c, ended } = build();
    let release!: () => void;
    ended.mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    let acknowledged = false;
    const request = c.end(dana, { sessionId: 'session', usage: { turnIds: ['answer'], transcriptionIds: [], final: true } }).then(() => {
      acknowledged = true;
    });
    await Promise.resolve();
    expect(acknowledged).toBe(false);
    release();
    await request;
    expect(acknowledged).toBe(true);
  });

  it('returns a retryable error when the final session export fails', async () => {
    const { c, ended } = build();
    ended.mockRejectedValueOnce(new Error('export unavailable'));
    const body = { sessionId: 'session', usage: { turnIds: ['answer'], transcriptionIds: [], final: true } };
    await expect(c.end(dana, body)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(c.end(dana, body)).resolves.toEqual({ ok: true });
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it.each([
    null,
    {},
    { turnIds: [], transcriptionIds: [], final: 'true' },
    { turnIds: [''], transcriptionIds: [], final: true },
    { turnIds: [], transcriptionIds: Array(2001).fill('id'), final: true },
  ])('refuses malformed or oversized receipts: %j', (body) => {
    expect(() => usageManifestBody(body)).toThrow(BadRequestException);
  });
  it('accepts response and transcription identifiers without trusting a client cost', () => {
    expect(usageManifestBody({ turnIds: ['response'], transcriptionIds: ['transcription:item'], final: true, cost: 999 })).toEqual({
      turnIds: ['response'],
      transcriptionIds: ['transcription:item'],
      final: true,
    });
  });
});

async function refused(work: () => Promise<unknown> | unknown): Promise<boolean> {
  try {
    await work();
    return false;
  } catch (e) {
    if (e instanceof BadRequestException) return true;
    throw e;
  }
}

describe('a spoken line sent to be saved', () => {
  const good = { sessionId: 'S1', role: 'user', text: 'how are they doing', source: 'realtime_model' };

  it('is taken when it has the shape the page sends', async () => {
    const { c } = build();
    await c.session(dana);
    expect(await c.logTranscript(dana, 'r1', good as never)).toMatchObject({ ok: true });
  });

  it.each([
    ['no body', undefined],
    ['a role that is neither side', { ...good, role: 'system' }],
    ['text that is not text', { ...good, text: { a: 1 } }],
    ['text past the limit', { ...good, text: 'x'.repeat(VOICE_TEXT_MAX + 1) }],
    ['a source the page never sends', { ...good, source: 'admin' }],
    ['no session', { ...good, sessionId: '' }],
    ['sources that are not a list', { ...good, role: 'assistant', sources: 'https://example.com' }],
    ['a source without a name and a link', { ...good, role: 'assistant', sources: [{ name: 1 }] }],
  ])('is refused with 400 for %s', async (_name, body) => {
    const { c, noted } = build();
    expect(await refused(() => c.logTranscript(dana, 'r1', body as never))).toBe(true);
    expect(noted).not.toHaveBeenCalled();
  });
});

describe('a tool call from the spoken model', () => {
  const good = {
    sessionId: 'S1',
    callId: 'k1',
    name: 'GetRevenueSummary',
    arguments: { customerName: 'Williams Collective', byGroup: false },
  };

  it('is taken when it has the shape the page sends', async () => {
    const { c, ran } = build();
    await c.session(dana);
    expect(await c.toolCall(dana, 'r1', good as never)).toMatchObject({ ok: true });
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no call id', { ...good, callId: undefined }],
    ['a tool name that is not text', { ...good, name: ['GetRevenueSummary'] }],
    ['arguments that are a list', { ...good, arguments: ['Williams Collective'] }],
    ['an argument holding an object', { ...good, arguments: { customerName: { $ne: null } } }],
    ['an argument past the limit', { ...good, arguments: { customerName: 'x'.repeat(VOICE_TEXT_MAX + 1) } }],
  ])('is refused with 400 for %s', async (_name, body) => {
    const { c, ran } = build();
    expect(await refused(() => c.toolCall(dana, 'r1', body as never))).toBe(true);
    expect(ran).not.toHaveBeenCalled();
  });

  it('takes a call with no arguments as one with none', async () => {
    const { c, ran } = build();
    await c.session(dana);
    await c.toolCall(dana, 'r1', { sessionId: 'S1', callId: 'k1', name: 'GetRevenueSummary' } as never);
    expect(ran).toHaveBeenCalledTimes(1);
  });
});

describe('diagnostics from the page', () => {
  const line = { at: '2026-11-09T22:00:00.000Z', level: 'info' as const, scope: 'voice', message: 'session minted' };

  it('is taken when it has the shape the page sends', () => {
    const { c, appended } = build();
    expect(c.logDiagnostics(dana, { sessionId: 'S1', lines: [line] })).toEqual({ ok: true, taken: 1 });
    expect(appended).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['lines that are not a list', { sessionId: 'S1', lines: 'session minted' }],
    ['a line that is not a line', { sessionId: 'S1', lines: [42] }],
    ['a level the page never sends', { sessionId: 'S1', lines: [{ ...line, level: 'fatal' }] }],
    ['a message past the limit', { sessionId: 'S1', lines: [{ ...line, message: 'x'.repeat(VOICE_TEXT_MAX + 1) }] }],
  ])('is refused with 400 for %s', async (_name, body) => {
    const { c, appended } = build();
    expect(await refused(() => c.logDiagnostics(dana, body as never))).toBe(true);
    expect(appended).not.toHaveBeenCalled();
  });
});

describe('a turn report from the page', () => {
  const good = {
    turnId: 't1',
    sessionId: 'S1',
    model: 'gpt-realtime',
    startedAt: 1,
    endedAt: 2,
    status: 'completed',
    failure: null,
    heard: 'how are they doing',
    said: 'Up on last year.',
    toolCalls: [],
    usage: null,
    firstTextMs: null,
    firstAudioMs: null,
    textDeltas: 3,
    audioDeltas: 0,
    rateLimits: [],
  };

  it('is taken when it has the shape the page sends', () => {
    const { c, turned } = build();
    expect(c.recordTurn(dana, good as never)).toMatchObject({ ok: true });
    expect(turned).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['tool calls that are not a list', { ...good, toolCalls: 'GetRevenueSummary' }],
    ['rate limits that are not a list', { ...good, rateLimits: {} }],
    ['what was heard past the limit', { ...good, heard: 'x'.repeat(VOICE_TEXT_MAX + 1) }],
    ['no turn id', { ...good, turnId: undefined }],
    ['unknown purpose', { ...good, purpose: 'other' }],
  ])('is refused with 400 for %s', async (_name, body) => {
    const { c, turned } = build();
    expect(await refused(() => c.recordTurn(dana, body as never))).toBe(true);
    expect(turned).not.toHaveBeenCalled();
  });
});
