import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import type { RealtimeToolCallResult } from '@nudge/shared';
import { HEADS_UP_RETRIES, HEADS_UP_RETRY_MS, HEADS_UP_SCHEDULE, RESEARCH_TOOL } from '@nudge/shared';

const [, SEARCH_SECOND, SEARCH_THIRD] = HEADS_UP_SCHEDULE.research;
const [ACCOUNT_FIRST, ACCOUNT_SECOND] = HEADS_UP_SCHEDULE.account;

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

import { VoiceController } from './voice-controller';
import type { VoiceLine } from './voice-controller';

interface Transport {
  onUserSpeechStarted(): void;
  onFunctionCall(call: { callId: string; name: string; args: Record<string, unknown>; turnId: string; exchangeId: string }): void;
}

interface Handle {
  sendFunctionResult: ReturnType<typeof vi.fn>;
  sayAside: ReturnType<typeof vi.fn>;
  cancelAside: ReturnType<typeof vi.fn>;
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function answered(): RealtimeToolCallResult {
  return {
    callId: 'c1',
    ok: true,
    outcome: 'answered',
    spoken: 'They opened a new site.',
    written: 'They opened a new site.',
    figures: [],
    asOf: '2026-01-31',
    refused: false,
  };
}

// a live session whose lookup answers only when the test says so
async function live(): Promise<{ c: VoiceController; lines: VoiceLine[]; handle: Handle; transport: Transport; answer: () => void }> {
  const lines: VoiceLine[] = [];
  const handle: Handle = { sendFunctionResult: vi.fn(), sayAside: vi.fn(() => true), cancelAside: vi.fn() };
  let connected: (h: unknown) => void = () => {};
  api.connect.mockImplementation(() => new Promise((r) => (connected = r)));
  let answer: () => void = () => {};
  api.callTool.mockImplementation(() => new Promise((r) => (answer = () => r(answered()))));
  const c = new VoiceController('tok', {
    onLine: (l) => lines.push(l),
    onStatus: vi.fn(),
    onPartial: vi.fn(),
    onAssistantPartial: vi.fn(),
  });
  const starting = c.start();
  await settle();
  connected({ close: vi.fn(), interrupt: vi.fn(), heardSettled: () => null, lookupsPending: () => false, askAgain: () => true, ...handle });
  await starting;
  const transport = (api.connect.mock.calls[0] as unknown as [Transport])[0];
  vi.useFakeTimers();
  return { c, lines, handle, transport, answer: () => answer() };
}

async function lookUp(transport: Transport, name: string): Promise<void> {
  transport.onFunctionCall({ callId: 'c1', name, args: { subject: 'Acme' }, turnId: 't1', exchangeId: 'e1' });
  await vi.advanceTimersByTimeAsync(0);
}

const said = (h: Handle): string[] => h.sayAside.mock.calls.map(([line]) => line as string);

describe('heads-ups while Nudge looks something up by voice', () => {
  beforeEach(() => {
    api.connect.mockReset();
    api.callTool.mockReset();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } });
    // the on-screen search note times itself on window, and these run without a browser
    vi.stubGlobal('window', {
      setTimeout: (go: () => void, ms: number) => setTimeout(go, ms),
      clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
      dispatchEvent: vi.fn(),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a web search says so at once, keeps the rep posted twice through the wait, and never says a fourth', async () => {
    const { c, lines, handle, transport, answer } = await live();
    try {
      await lookUp(transport, RESEARCH_TOOL);
      expect(said(handle)).toHaveLength(1);
      expect(said(handle)[0]).toMatch(/web|online/i);
      await vi.advanceTimersByTimeAsync(SEARCH_SECOND - 100);
      expect(said(handle)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(100);
      expect(said(handle)).toHaveLength(2);
      expect(said(handle)[1]).toMatch(/still/i);
      await vi.advanceTimersByTimeAsync(SEARCH_THIRD - SEARCH_SECOND);
      expect(said(handle)).toHaveLength(3);
      expect(said(handle)[2]).toMatch(/almost|nearly/i);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(said(handle)).toHaveLength(3);
      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(handle.sendFunctionResult).toHaveBeenCalledOnce();
      // nothing of the heads-ups is kept as a line of the conversation
      expect(lines.filter((l) => l.role === 'assistant')).toHaveLength(0);
    } finally {
      c.stop();
    }
  });

  it('a web search answered early stops the heads-ups still to come', async () => {
    const { c, handle, transport, answer } = await live();
    try {
      await lookUp(transport, RESEARCH_TOOL);
      await vi.advanceTimersByTimeAsync(SEARCH_SECOND);
      answer();
      await vi.advanceTimersByTimeAsync(SEARCH_THIRD * 2);
      expect(said(handle)).toHaveLength(2);
    } finally {
      c.stop();
    }
  });

  it('a web search that starts while the line is still busy says so as soon as it is free', async () => {
    const { c, handle, transport } = await live();
    try {
      handle.sayAside.mockReturnValueOnce(false).mockReturnValueOnce(false);
      await lookUp(transport, RESEARCH_TOOL);
      await vi.advanceTimersByTimeAsync(HEADS_UP_RETRY_MS * 2);
      const results = handle.sayAside.mock.results.map((r) => r.value);
      expect(results).toEqual([false, false, true]);
    } finally {
      c.stop();
    }
  });

  it('an account answer that comes back quickly gets none', async () => {
    const { c, handle, transport, answer } = await live();
    try {
      await lookUp(transport, 'GetRevenueSummary');
      await vi.advanceTimersByTimeAsync(1000);
      answer();
      await vi.advanceTimersByTimeAsync(ACCOUNT_SECOND * 2);
      expect(handle.sayAside).not.toHaveBeenCalled();
    } finally {
      c.stop();
    }
  });

  it('a slow account lookup waits a few seconds, then is said to be pulled up, never searched for on the web', async () => {
    const { c, handle, transport } = await live();
    try {
      await lookUp(transport, 'GetRevenueSummary');
      await vi.advanceTimersByTimeAsync(ACCOUNT_FIRST - 100);
      expect(handle.sayAside).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(100);
      expect(said(handle)).toHaveLength(1);
      expect(said(handle)[0]).not.toMatch(/web|online/i);
    } finally {
      c.stop();
    }
  });

  it('the next search sounds different from the last', async () => {
    const { c, handle, transport, answer } = await live();
    try {
      await lookUp(transport, RESEARCH_TOOL);
      answer();
      await vi.advanceTimersByTimeAsync(0);
      await lookUp(transport, RESEARCH_TOOL);
      expect(said(handle)).toHaveLength(2);
      expect(said(handle)[1]).not.toBe(said(handle)[0]);
    } finally {
      c.stop();
    }
  });

  it('the rep talking over a heads-up stops it and the one after, and the search still answers', async () => {
    const { c, handle, transport, answer } = await live();
    try {
      await lookUp(transport, RESEARCH_TOOL);
      transport.onUserSpeechStarted();
      expect(handle.cancelAside).toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SEARCH_THIRD);
      expect(said(handle)).toHaveLength(1);
      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(handle.sendFunctionResult).toHaveBeenCalledOnce();
    } finally {
      c.stop();
    }
  });

  it("the rep's own words landing after the lookup began do not silence it", async () => {
    const { c, handle, transport } = await live();
    try {
      await lookUp(transport, 'GetRevenueSummary');
      transport.onUserSpeechStarted();
      await vi.advanceTimersByTimeAsync(ACCOUNT_FIRST);
      expect(said(handle)).toHaveLength(1);
    } finally {
      c.stop();
    }
  });

  it('stopping voice mid search ends the heads-ups with it', async () => {
    const { c, handle, transport } = await live();
    await lookUp(transport, RESEARCH_TOOL);
    c.stop();
    await vi.advanceTimersByTimeAsync(SEARCH_THIRD * 2);
    expect(handle.sayAside).toHaveBeenCalledOnce();
  });

  it('a first heads-up the line never frees up for is given up, and the next still comes', async () => {
    const { c, handle, transport } = await live();
    try {
      let busy = true;
      handle.sayAside.mockImplementation(() => !busy);
      await lookUp(transport, RESEARCH_TOOL);
      await vi.advanceTimersByTimeAsync(HEADS_UP_RETRY_MS * (HEADS_UP_RETRIES + 2));
      const tries = handle.sayAside.mock.calls.length;
      expect(tries).toBe(HEADS_UP_RETRIES + 1);
      busy = false;
      await vi.advanceTimersByTimeAsync(SEARCH_SECOND);
      expect(handle.sayAside.mock.results.at(-1)?.value).toBe(true);
      expect(said(handle).at(-1)).toMatch(/still/i);
    } finally {
      c.stop();
    }
  });
});
