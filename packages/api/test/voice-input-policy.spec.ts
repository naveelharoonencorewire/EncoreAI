import { describe, it, expect, vi, afterEach } from 'vitest';
import { OpenAiRealtimeBroker } from '../src/realtime/realtime.broker';
import type { PermissionScope } from '@nudge/shared';

afterEach(() => vi.unstubAllGlobals());
describe('voice session input policy', () => {
  it('filters noise before VAD and requires validation before replying or interrupting', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ value: 'ephemeral' }) }));
    vi.stubGlobal('fetch', fetch);
    const broker = new OpenAiRealtimeBroker({ apiKey: 'test', model: 'test', voice: 'marin', language: 'en', speed: 1 });
    await broker.createSession({ userId: 'u1' } as PermissionScope);
    const [, request] = fetch.mock.calls[0] as unknown as [string, { body: string }];
    const { session } = JSON.parse(request.body);
    expect(session.include).toContain('item.input_audio_transcription.logprobs');
    expect(session.audio.input.noise_reduction).toEqual({ type: 'near_field' });
    expect(session.audio.input.turn_detection).toEqual({
      type: 'server_vad',
      threshold: 0.65,
      prefix_padding_ms: 300,
      silence_duration_ms: 650,
      create_response: false,
      interrupt_response: false,
    });
  });
});
