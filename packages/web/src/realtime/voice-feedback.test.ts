import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import type { AnswerChart, RealtimeToolCallResult, RealtimeTurnReport, RealtimeUsageManifest } from '@nudge/shared';

const api = vi.hoisted(() => ({ callTool: vi.fn(), connect: vi.fn() }));
vi.mock('./speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('./openai-transport', () => ({ connectOpenAiRealtime: api.connect }));
vi.mock('./realtime-api', () => ({
  callTool: api.callTool,
  createSession: vi.fn(async () => ({
    clientSecret: 'secret',
    realtimeUrl: 'https://realtime.example/sdp',
    sessionId: 's1',
    mode: 'openai',
    config: { tools: [] },
  })),
  endSession: vi.fn(),
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

import { VoiceController, VOICE_NOT_AVAILABLE } from './voice-controller';
import type { VoiceLine } from './voice-controller';
import { createSession, endSession, reportTurn } from './realtime-api';
import { setDevEntity, voiceHeaders } from '../api';

interface Transport {
  onUsageFinished(usage: RealtimeUsageManifest): void;
  onTurnFinished(turn: RealtimeTurnReport): void;
  onTranscript(role: 'assistant' | 'user', text: string): void;
  onFunctionCall(call: { callId: string; name: string; args: Record<string, unknown>; turnId: string; exchangeId: string }): void;
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const chart: AnswerChart = {
  kind: 'bar',
  title: 'Account sales',
  measure: 'Sales',
  unit: 'money',
  period: 'Purchase period',
  source: 'Ledger',
  asOf: '2026-01-31',
  partial: false,
  points: [
    { label: 'A', value: 100, display: '$100' },
    { label: 'B', value: 50, display: '$50' },
  ],
};

function answered(over: Partial<RealtimeToolCallResult> = {}): RealtimeToolCallResult {
  return {
    callId: 'c1',
    ok: true,
    outcome: 'answered',
    spoken: 'Sales were $100.',
    written: 'Sales: $100',
    figures: ['Sales: $100'],
    asOf: '2026-01-31',
    refused: false,
    correlationId: 'turn-1',
    ...over,
  };
}

// a live session with the transport stood in, so a lookup and the line said over it can be played through
async function live(): Promise<{ c: VoiceController; lines: VoiceLine[]; sent: ReturnType<typeof vi.fn>; transport: Transport }> {
  const lines: VoiceLine[] = [];
  const sent = vi.fn();
  let connected: (h: unknown) => void = () => {};
  api.connect.mockImplementation(() => new Promise((r) => (connected = r)));
  const c = new VoiceController('tok', {
    onLine: (l) => lines.push(l),
    onStatus: vi.fn(),
    onPartial: vi.fn(),
    onAssistantPartial: vi.fn(),
  });
  const starting = c.start();
  await settle();
  connected({
    close: vi.fn(),
    sendFunctionResult: sent,
    interrupt: vi.fn(),
    heardSettled: () => null,
    lookupsPending: () => false,
    askAgain: () => false,
  });
  await starting;
  const transport = (api.connect.mock.calls[0] as unknown as [Transport])[0];
  return { c, lines, sent, transport };
}

async function lookUp(transport: Transport): Promise<void> {
  transport.onFunctionCall({
    callId: 'c1',
    name: 'GetRevenueSummary',
    args: { customerName: 'Williams Collective' },
    turnId: 't1',
    exchangeId: 'e1',
  });
  await settle();
}

describe('the attachments on a spoken answer', () => {
  beforeEach(() => {
    api.connect.mockReset();
    api.callTool.mockReset();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setDevEntity(null);
  });

  it('uploads final usage after teardown using the original distributor scope', async () => {
    vi.mocked(reportTurn).mockClear();
    let release!: () => void;
    vi.mocked(reportTurn).mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    setDevEntity(1004);
    const { c, transport } = await live();
    const headers = voiceHeaders('tok');
    c.stop();
    vi.mocked(endSession).mockClear();
    setDevEntity(1005);
    const turn = { sessionId: 's1', turnId: 'final' } as RealtimeTurnReport;
    transport.onTurnFinished(turn);
    expect(reportTurn).toHaveBeenCalledExactlyOnceWith('tok', turn, headers);
    const manifest = { turnIds: ['final'], transcriptionIds: [], final: true };
    transport.onUsageFinished(manifest);
    expect(endSession).not.toHaveBeenCalled();
    release();
    await settle();
    expect(endSession).toHaveBeenLastCalledWith('tok', 's1', 'usage_final', headers, manifest);
  });

  it('keeps a collapsed visualization on its own spoken answer and out of model input', async () => {
    api.callTool.mockResolvedValueOnce(answered({ availableChart: chart }));
    const { c, lines, sent, transport } = await live();
    try {
      await lookUp(transport);
      expect(JSON.parse(sent.mock.calls[0][1])).not.toHaveProperty('availableChart');
      transport.onTranscript('assistant', 'The results.');
      expect(lines.at(-1)?.chart).toBeUndefined();
      expect(lines.at(-1)?.availableChart).toEqual(chart);
      transport.onTranscript('assistant', 'Something else.');
      expect(lines.at(-1)?.availableChart).toBeUndefined();
    } finally {
      c.stop();
    }
  });

  it('rate the lookup the line was said over, and the model never sees the id', async () => {
    api.callTool.mockResolvedValueOnce(answered());
    const { c, lines, sent, transport } = await live();
    try {
      await lookUp(transport);
      expect(JSON.parse(sent.mock.calls[0][1])).not.toHaveProperty('correlationId');
      transport.onTranscript('assistant', 'Sales were $100.');
      expect(lines.at(-1)).toMatchObject({ role: 'assistant', text: 'Sales were $100.', correlationId: 'turn-1' });
    } finally {
      c.stop();
    }
  });

  it('go on that line only, never the next one the model says without a lookup', async () => {
    api.callTool.mockResolvedValueOnce(answered());
    const { c, lines, transport } = await live();
    try {
      await lookUp(transport);
      transport.onTranscript('assistant', 'Sales were $100.');
      transport.onTranscript('user', 'Thanks');
      transport.onTranscript('assistant', 'Anything else?');
      expect(lines.at(-1)?.correlationId).toBeUndefined();
    } finally {
      c.stop();
    }
  });

  it('are left off a question back, as on a typed reply', async () => {
    api.callTool.mockResolvedValueOnce(
      answered({ outcome: 'clarify', spoken: 'Which Williams?', written: 'Which Williams?', figures: [] }),
    );
    const { c, lines, transport } = await live();
    try {
      await lookUp(transport);
      transport.onTranscript('assistant', 'Which Williams?');
      expect(lines.at(-1)?.correlationId).toBeUndefined();
    } finally {
      c.stop();
    }
  });

  it('shows a chart on the spoken reply only and keeps its payload away from the model', async () => {
    api.callTool.mockResolvedValueOnce(answered({ chart }));
    const { c, lines, sent, transport } = await live();
    try {
      await lookUp(transport);
      expect(JSON.parse(sent.mock.calls[0][1])).not.toHaveProperty('chart');
      transport.onTranscript('assistant', 'Here is the chart.');
      expect(lines.at(-1)?.chart).toEqual(chart);
      transport.onTranscript('user', 'Thanks');
      transport.onTranscript('assistant', 'Anything else?');
      expect(lines.at(-1)?.chart).toBeUndefined();
    } finally {
      c.stop();
    }
  });

  it('shows all account choices while the model receives the numbered spoken page', async () => {
    const options = ['A', 'B', 'C', 'D'];
    api.callTool.mockResolvedValueOnce(
      answered({
        outcome: 'clarify',
        spoken: 'Choose an account. 1. A. 2. B. 3. C. Say more choices for the rest.',
        written: 'Choose A, B, C or D',
        clarificationOptions: options,
        spokenChoicePage: true,
      }),
    );
    const { c, lines, sent, transport } = await live();
    try {
      await lookUp(transport);
      expect(lines.at(-1)?.options).toEqual(options);
      const modelResult = JSON.parse(sent.mock.calls[0][1]);
      expect(modelResult).not.toHaveProperty('clarificationOptions');
      expect(modelResult).not.toHaveProperty('spokenChoicePage');
      expect(modelResult.written).toBe(modelResult.spoken);
      expect(modelResult.spoken).toContain('3. C.');
      expect(modelResult.spoken).not.toContain('D');
    } finally {
      c.stop();
    }
  });

  it('shows a repeated whole-question attachment once while keeping distinct attachments', async () => {
    const { c, lines, transport } = await live();
    try {
      for (const [i, onScreen] of [
        'Product results: Sales\n\nUnits',
        'Margin results',
        'Product results: Sales\n\nUnits',
        'Sales',
      ].entries()) {
        api.callTool.mockResolvedValueOnce(answered({ onScreen }));
        transport.onFunctionCall({ callId: `c${i}`, name: 'AskNudge', args: {}, turnId: 't1', exchangeId: 'e1' });
        await settle();
      }
      transport.onTranscript('assistant', 'Here are the results.');
      const attachments = lines
        .filter((l) => l.unspoken)
        .map((l) => l.text)
        .join('\n');
      expect(attachments.match(/Product results/g)).toHaveLength(1);
      expect(attachments).toContain('Margin results');
      expect(attachments).toContain('\nSales');
    } finally {
      c.stop();
    }
  });

  it('shows the chart even when the model never delivers the spoken reply', async () => {
    api.callTool.mockResolvedValueOnce(answered({ chart }));
    const { c, lines, transport } = await live();
    vi.useFakeTimers();
    vi.stubGlobal('window', { dispatchEvent: vi.fn(), setTimeout, clearTimeout });
    try {
      transport.onFunctionCall({
        callId: 'c1',
        name: 'AskNudge',
        args: { asked: 'Visualize that for me' },
        turnId: 't1',
        exchangeId: 'e1',
      });
      await vi.advanceTimersByTimeAsync(6001);
      expect(lines.at(-1)).toMatchObject({ role: 'assistant', unspoken: true, chart });
    } finally {
      c.stop();
      vi.useRealTimers();
    }
  });
});

describe('the offline browser recognizer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(['network', 'audio-capture', 'language-not-supported', 'no-speech', 'aborted'])(
    'stops retrying failed services but allows normal silence/cancellation: %s',
    async (error) => {
      const rec = {
        onstart: null as (() => void) | null,
        onerror: null as ((event: { error: string }) => void) | null,
        onend: null as (() => void) | null,
        start: vi.fn(),
        abort: vi.fn(),
      };
      const notices = vi.fn();
      vi.stubGlobal('window', {
        SpeechRecognition: function () {
          return rec;
        },
        dispatchEvent: notices,
        setTimeout,
        clearTimeout,
      });
      vi.mocked(createSession).mockResolvedValueOnce({
        mode: 'fake',
        sessionId: 'sim',
        clientSecret: null,
        expiresAt: null,
        realtimeUrl: null,
        config: { model: '', voice: '', instructions: '', tools: [], turnDetection: 'server_vad', language: 'en', speed: 1 },
      });
      const onStatus = vi.fn();
      const c = new VoiceController('tok', {
        onLine: vi.fn(),
        onStatus,
        onPartial: vi.fn(),
        onAssistantPartial: vi.fn(),
      });
      try {
        await c.start();
        rec.onstart?.();
        rec.onerror?.({ error });
        const routine = error === 'no-speech' || error === 'aborted';
        if (routine) {
          rec.onend?.();
          await vi.advanceTimersByTimeAsync(4001);
          expect(onStatus.mock.calls.at(-1)?.[0].state).toBe('listening');
          expect(rec.start).toHaveBeenCalledTimes(2);
          expect(rec.abort).not.toHaveBeenCalled();
        } else {
          await vi.advanceTimersByTimeAsync(4001);
          expect(onStatus.mock.calls.at(-1)?.[0]).toMatchObject({ state: 'degraded_text', hint: 'Voice unavailable - using text' });
          expect(rec.abort).toHaveBeenCalledOnce();
          expect(rec.onend).toBeNull();
          expect(rec.start).toHaveBeenCalledOnce();
          expect(endSession).toHaveBeenCalledWith('tok', 'sim', 'fell_back_to_text');
          expect(notices.mock.calls.at(-1)?.[0].detail).toBe(VOICE_NOT_AVAILABLE);
        }
      } finally {
        c.stop();
      }
    },
  );
});
