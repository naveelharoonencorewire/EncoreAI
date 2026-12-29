import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { connectOpenAiRealtime, readUsage } from './openai-transport';
import type { OpenAiConnectArgs } from './openai-transport';

let receive: (e: { data: string }) => void;
const send = vi.fn();
const track = { enabled: false, stop: vi.fn() };
const channel = {
  readyState: 'open',
  send,
  close: vi.fn(),
  set onmessage(value: typeof receive) {
    receive = value;
  },
};
class Peer {
  addTrack() {}
  createDataChannel() {
    return channel;
  }
  async createOffer() {
    return { sdp: 'offer' };
  }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() {}
}
function args(mode: 'hands-free' | 'push-to-talk' = 'hands-free'): OpenAiConnectArgs {
  return {
    session: {
      clientSecret: 'test',
      realtimeUrl: '/test',
      sessionId: 'session',
      mode: 'openai',
      config: {},
    } as OpenAiConnectArgs['session'],
    stream: { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream,
    inputPreferences: { inputMode: mode, noiseReduction: 'far_field' },
    onFunctionCall: vi.fn(),
    onTranscript: vi.fn(),
    onAssistantDelta: vi.fn(),
    onModelSpeaking: vi.fn(),
    onModelDone: vi.fn(),
    onUserSpeechStarted: vi.fn(),
    onTurnFinished: vi.fn(),
    onError: vi.fn(),
    onDropped: vi.fn(),
    onUnclearSpeech: vi.fn(),
  };
}
const event = (type: string, extra: Record<string, unknown> = {}) =>
  receive({ data: JSON.stringify({ type, item_id: 'audio1', ...extra }) });
const sent = () => send.mock.calls.map(([raw]) => JSON.parse(raw));
beforeEach(() => {
  vi.stubGlobal('RTCPeerConnection', Peer);
  vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
  vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
  track.enabled = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('validated Realtime responses', () => {
  it('preserves cached audio and text separately', () => {
    expect(
      readUsage({
        input_tokens: 1000,
        output_tokens: 120,
        total_tokens: 1120,
        input_token_details: {
          text_tokens: 600,
          audio_tokens: 400,
          cached_tokens: 800,
          cached_tokens_details: { text_tokens: 500, audio_tokens: 300 },
        },
        output_token_details: { text_tokens: 20, audio_tokens: 100 },
      }),
    ).toMatchObject({
      inputTextTokens: 600,
      inputAudioTokens: 400,
      cachedInputTextTokens: 500,
      cachedInputAudioTokens: 300,
      outputTextTokens: 20,
      outputAudioTokens: 100,
    });
  });

  it('reports billed transcription even when speech validation rejects the words, and closes with a receipt manifest', async () => {
    const a = { ...args(), onUsageFinished: vi.fn() };
    const handle = await connectOpenAiRealtime(a);
    event('input_audio_buffer.committed');
    event('conversation.item.input_audio_transcription.completed', { transcript: '[cough]', usage: { type: 'duration', seconds: 12 } });
    expect(a.onTurnFinished).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: 'transcription',
        model: 'gpt-transcribe',
        turnId: 'transcription:audio1',
        heard: null,
        said: null,
        usage: expect.objectContaining({ audioSeconds: 12 }),
      }),
    );
    expect(a.onTranscript).not.toHaveBeenCalled();
    handle.close();
    expect(a.onUsageFinished).toHaveBeenCalledWith({ turnIds: [], transcriptionIds: ['transcription:audio1'], final: true });
  });

  it('does not certify a final bill when the last transcription never returns', async () => {
    vi.useFakeTimers();
    const a = { ...args(), onUsageFinished: vi.fn() };
    const handle = await connectOpenAiRealtime(a);
    event('input_audio_buffer.committed');
    handle.close();
    await vi.advanceTimersByTimeAsync(3000);
    expect(a.onUsageFinished).toHaveBeenCalledWith({ turnIds: [], transcriptionIds: ['transcription:audio1'], final: false });
  });
  it('does not interrupt or reply to a cough, and deletes its audio item', async () => {
    const a = args();
    const handle = await connectOpenAiRealtime(a);
    event('input_audio_buffer.speech_started');
    expect(a.onUserSpeechStarted).not.toHaveBeenCalled();
    event('conversation.item.input_audio_transcription.completed', { transcript: '[cough]' });
    expect(a.onTranscript).not.toHaveBeenCalled();
    expect(sent().filter((x) => x.type === 'response.create')).toHaveLength(0);
    expect(sent()).toContainEqual({ type: 'conversation.item.delete', item_id: 'audio1' });
    handle.close();
  });
  it('asks for a retry on low confidence and accepts a clear option exactly once', async () => {
    const a = args();
    const handle = await connectOpenAiRealtime(a);
    event('conversation.item.input_audio_transcription.completed', { transcript: 'car', logprobs: [{ logprob: -2 }] });
    expect(a.onUnclearSpeech).toHaveBeenCalledOnce();
    event('conversation.item.input_audio_transcription.completed', {
      item_id: 'audio2',
      transcript: 'option one',
      logprobs: [{ logprob: -0.05 }],
    });
    expect(a.onTranscript).toHaveBeenCalledExactlyOnceWith('user', 'option one');
    expect(sent().filter((x) => x.type === 'response.create')).toHaveLength(1);
    handle.close();
  });
  it('uses manual turn commits for push-to-talk and the selected noise profile', async () => {
    vi.useFakeTimers();
    const a = args('push-to-talk');
    const handle = await connectOpenAiRealtime(a);
    expect(sent()[0].session.audio.input).toEqual({ noise_reduction: { type: 'far_field' }, turn_detection: null });
    expect(track.enabled).toBe(false);
    expect(handle.beginPushToTalk()).toBe(true);
    expect(track.enabled).toBe(true);
    vi.advanceTimersByTime(800);
    handle.endPushToTalk();
    expect(track.enabled).toBe(false);
    vi.advanceTimersByTime(150);
    expect(sent().filter((x) => x.type === 'input_audio_buffer.commit')).toHaveLength(1);
    expect(sent().filter((x) => x.type === 'response.create')).toHaveLength(0);
    event('input_audio_buffer.committed');
    event('conversation.item.input_audio_transcription.completed', { transcript: 'yes' });
    expect(sent().filter((x) => x.type === 'response.create')).toHaveLength(1);
    handle.close();
  });
});
