import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISUAL_OFFER } from '@nudge/shared';
import { connectLive, fitForLive, LIVE_CLOSE_WAIT_MS, LIVE_SAY_CHARS } from './live-connection';
import { createLiveSession, endSession, reportLiveUsage } from './realtime-api';
import { voiceHeaders } from '../api';

vi.mock('../api', () => ({ voiceHeaders: vi.fn(() => ({ 'x-nudge-entity': '1004' })) }));

vi.mock('./realtime-api', () => ({
  createLiveSession: vi.fn(async () => ({
    sessionId: 'live-1',
    providerSessionId: 'live_provider',
    sdp: 'answer',
    model: 'gpt-live-1',
    voice: 'marin',
  })),
  reportLiveUsage: vi.fn(async () => {}),
  endSession: vi.fn(),
}));

describe('an answer handed to GPT-Live', () => {
  it('is passed on whole when it fits', () => {
    expect(fitForLive('Hatco is up 4 percent.\n\nIts best month was March.')).toBe('Hatco is up 4 percent. Its best month was March.');
  });

  it('is cut at the last sentence that fits, with a pointer to the screen', () => {
    const long = Array.from({ length: 80 }, (_, i) => `Account ${i} grew by ${i} percent this year.`).join(' ');
    const said = fitForLive(long);
    expect(said.length).toBeLessThanOrEqual(LIVE_SAY_CHARS);
    expect(said).toMatch(/this year\. The rest is on screen\.$/);
  });

  it('keeps a server-selected visual offer audible when the answer is shortened', () => {
    const said = fitForLive('Monthly sales are on screen. '.repeat(100) + VISUAL_OFFER);
    expect(said.length).toBeLessThanOrEqual(LIVE_SAY_CHARS);
    expect(said.endsWith(VISUAL_OFFER)).toBe(true);
  });
});

describe('GPT-Live usage and graceful close', () => {
  let receive: (event: Record<string, unknown>) => void;
  const channel = { readyState: 'open', send: vi.fn(), close: vi.fn(), onmessage: null as ((event: MessageEvent<string>) => void) | null };
  const pc = {
    iceGatheringState: 'complete',
    connectionState: 'connected',
    localDescription: { sdp: 'offer' },
    createDataChannel: () => channel,
    addTrack: vi.fn(),
    close: vi.fn(),
    createOffer: async () => ({ sdp: 'offer' }),
    setLocalDescription: async () => {},
    setRemoteDescription: async () => {},
  };
  const h = { onStarted: vi.fn(), onHeard: vi.fn(), onSaid: vi.fn(), onDelegation: vi.fn(), onClosed: vi.fn(), onError: vi.fn() };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.mocked(voiceHeaders).mockReturnValue({ 'x-nudge-entity': '1004' });
    vi.mocked(reportLiveUsage).mockResolvedValue(undefined);
    vi.stubGlobal(
      'RTCPeerConnection',
      vi.fn(function () {
        return pc;
      }),
    );
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
    channel.readyState = 'open';
    receive = (event) => channel.onmessage?.({ data: JSON.stringify(event) } as MessageEvent<string>);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const connect = () => connectLive('token', { getAudioTracks: () => [] } as unknown as MediaStream, {}, h);

  it('forwards cumulative seconds and waits for final usage before releasing the data channel', async () => {
    const conn = await connect();
    for (const seconds of [12, 15, 12]) receive({ type: 'session.usage.updated', usage: { seconds } });
    await vi.advanceTimersByTimeAsync(0);
    expect(reportLiveUsage).toHaveBeenCalledTimes(2);
    expect(reportLiveUsage).toHaveBeenLastCalledWith('token', { sessionId: 'live-1', seconds: 15, final: false }, expect.anything());
    const closing = conn.close();
    expect(channel.send).toHaveBeenCalledWith(JSON.stringify({ type: 'session.close' }));
    expect(channel.close).not.toHaveBeenCalled();
    expect(conn.send({ type: 'session.commentary.append' })).toBe(false);
    receive({ type: 'session.closed', usage: { seconds: 900 }, reason: 'close_requested' });
    await closing;
    expect(reportLiveUsage).toHaveBeenLastCalledWith('token', { sessionId: 'live-1', seconds: 900, final: true }, expect.anything());
    expect(channel.close).toHaveBeenCalledOnce();
    expect(pc.close).toHaveBeenCalledOnce();
    await conn.close();
    expect(channel.send).toHaveBeenCalledOnce();
  });

  it('does not finish closing while the final usage request is still pending', async () => {
    const conn = await connect();
    let finish!: () => void;
    vi.mocked(reportLiveUsage).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const closing = conn.close();
    receive({ type: 'session.closed', usage: { seconds: 900 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(pc.close).not.toHaveBeenCalled();
    finish();
    await closing;
    expect(pc.close).toHaveBeenCalledOnce();
  });

  it('releases the microphone immediately while final billing events drain', async () => {
    const stop = vi.fn();
    const conn = await connectLive('token', { getAudioTracks: () => [{ stop }] } as unknown as MediaStream, {}, h);
    const closing = conn.close();
    expect(stop).toHaveBeenCalledOnce();
    expect(channel.close).not.toHaveBeenCalled();
    receive({ type: 'session.closed', usage: { seconds: 30 } });
    await closing;
  });

  it('closes after a bounded wait and explicitly reports missing final usage', async () => {
    const conn = await connect();
    receive({ type: 'session.usage.updated', usage: { seconds: 15 } });
    const closing = conn.close();
    await vi.advanceTimersByTimeAsync(LIVE_CLOSE_WAIT_MS);
    await closing;
    expect(pc.close).toHaveBeenCalledOnce();
    expect(h.onError).toHaveBeenCalledWith('GPT-Live final usage is incomplete');
    expect(reportLiveUsage).not.toHaveBeenCalledWith('token', expect.objectContaining({ final: true }), expect.anything());
  });

  it('records provider-initiated closure too, without another close command', async () => {
    await connect();
    receive({ type: 'session.closed', usage: { seconds: 30 }, reason: 'expired' });
    await vi.advanceTimersByTimeAsync(0);
    expect(reportLiveUsage).toHaveBeenCalledWith('token', { sessionId: 'live-1', seconds: 30, final: true }, expect.anything());
    expect(h.onClosed).toHaveBeenCalledWith('expired');
    expect(channel.send).not.toHaveBeenCalled();
  });

  it('logs a failed upload without preventing cleanup', async () => {
    const conn = await connect();
    vi.mocked(reportLiveUsage).mockRejectedValue(new Error('unavailable'));
    const closing = conn.close();
    receive({ type: 'session.closed', usage: { seconds: 30 } });
    await closing;
    expect(h.onError).toHaveBeenCalledWith('GPT-Live usage could not be recorded');
    expect(h.onError).toHaveBeenCalledWith('GPT-Live final usage is incomplete');
    expect(pc.close).toHaveBeenCalledOnce();
  });

  it('uploads cumulative snapshots in order before closing the session', async () => {
    const conn = await connect();
    let finishFirst!: () => void;
    vi.mocked(reportLiveUsage).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        }),
    );
    receive({ type: 'session.usage.updated', usage: { seconds: 15 } });
    await vi.advanceTimersByTimeAsync(0);
    receive({ type: 'session.usage.updated', usage: { seconds: 29 } });
    const closing = conn.close();
    receive({ type: 'session.closed', usage: { seconds: 45 } });
    await vi.advanceTimersByTimeAsync(0);
    expect(reportLiveUsage).toHaveBeenCalledOnce();
    expect(pc.close).not.toHaveBeenCalled();
    finishFirst();
    await closing;
    expect(vi.mocked(reportLiveUsage).mock.calls.map(([, r]) => [r.seconds, r.final])).toEqual([
      [15, false],
      [29, false],
      [45, true],
    ]);
    expect(pc.close).toHaveBeenCalledOnce();
  });

  it('ignores malformed usage and preserves the session returned by the API', async () => {
    const conn = await connect();
    for (const seconds of [-1, 7201, '12', null]) receive({ type: 'session.usage.updated', usage: { seconds } });
    expect(reportLiveUsage).not.toHaveBeenCalled();
    expect(conn.session.providerSessionId).toBe('live_provider');
    expect(createLiveSession).toHaveBeenCalledWith('token', { sdp: 'offer' }, expect.anything());
    const closing = conn.close();
    receive({ type: 'session.closed' });
    await closing;
    expect(h.onError).toHaveBeenCalledWith('GPT-Live final usage is incomplete');
  });

  it('finishes usage and closes the server session under the original distributor after a scope switch', async () => {
    const conn = await connect();
    vi.mocked(voiceHeaders).mockReturnValue({ 'x-nudge-entity': 'another' });
    const closing = conn.close('entity_changed');
    expect(endSession).not.toHaveBeenCalled();
    receive({ type: 'session.closed', usage: { seconds: 30 } });
    await closing;
    expect(reportLiveUsage).toHaveBeenCalledWith('token', { sessionId: 'live-1', seconds: 30, final: true }, { 'x-nudge-entity': '1004' });
    expect(endSession).toHaveBeenCalledWith('token', 'live-1', 'entity_changed', { 'x-nudge-entity': '1004' });
  });
});
