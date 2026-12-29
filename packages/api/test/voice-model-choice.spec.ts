import { describe, it, expect, vi, afterEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { OpenAiRealtimeBroker, reasoningFor } from '../src/realtime/realtime.broker';
import { sessionRequest } from '../src/realtime/realtime.controller';
import type { PermissionScope } from '@nudge/shared';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function minted(model?: 'gpt-realtime-2.1', serverModel = 'gpt-realtime') {
  const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ value: 'ephemeral' }) }));
  vi.stubGlobal('fetch', fetch);
  const broker = new OpenAiRealtimeBroker({ apiKey: 'test', model: serverModel, voice: 'marin', language: 'en', speed: 1 });
  const created = await broker.createSession({ userId: 'u1' } as PermissionScope, undefined, model);
  const [, request] = fetch.mock.calls[0] as unknown as [string, { body: string }];
  return { created, session: JSON.parse(request.body).session };
}

describe('voice model picked in the settings', () => {
  it('runs on the server model when nothing is picked', async () => {
    const { created, session } = await minted();
    expect(session.model).toBe('gpt-realtime');
    expect(created.config.model).toBe('gpt-realtime');
  });

  it('runs on the picked model for that session', async () => {
    const { created, session } = await minted('gpt-realtime-2.1');
    expect(session.model).toBe('gpt-realtime-2.1');
    expect(created.config.model).toBe('gpt-realtime-2.1');
  });

  it('asks the 2.x models for low reasoning and leaves the original without the field', async () => {
    expect((await minted('gpt-realtime-2.1')).session.reasoning).toEqual({ effort: 'low' });
    expect((await minted()).session).not.toHaveProperty('reasoning');
    vi.stubEnv('NUDGE_REALTIME_REASONING', 'medium');
    expect(reasoningFor('gpt-realtime-2')).toEqual({ effort: 'medium' });
    expect(reasoningFor('gpt-realtime-2.1-mini')).toEqual({ effort: 'medium' });
    expect(reasoningFor('gpt-realtime-2025-08-28')).toBeUndefined();
  });

  it('opens GPT-Live with client delegation, the conversation so far and a hashed user id', async () => {
    vi.stubEnv('NUDGE_LIVE_VOICE', '');
    const fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ session: { id: 'live_1' }, transport: { type: 'webrtc', sdp: 'answer' } }),
    }));
    vi.stubGlobal('fetch', fetch);
    const broker = new OpenAiRealtimeBroker({ apiKey: 'test', model: 'gpt-realtime-2.1', voice: 'echo', language: 'en', speed: 1 });
    const created = await broker.createLiveSession({ userId: 'u1', tenantId: 't1' } as PermissionScope, 'offer', 'Rep: how is Hatco doing');
    const [url, request] = fetch.mock.calls[0] as unknown as [string, { body: string; headers: Record<string, string> }];
    const body = JSON.parse(request.body);
    expect(url).toBe('https://api.openai.com/v1/live/sessions');
    expect(body.transport).toEqual({ type: 'webrtc', sdp: 'offer' });
    expect(body.session).toMatchObject({ model: 'gpt-live-1', audio: { output: { voice: 'cedar' } }, delegation: { type: 'client' } });
    expect(body.session.instructions).toContain('<|SpawnThinking|>');
    expect(body.session.instructions).toContain('Say full month names in dates and date ranges');
    expect(body.session.input[0].content[0].text).toContain('Rep: how is Hatco doing');
    expect(request.headers['OpenAI-Safety-Identifier']).toMatch(/^[0-9a-f]{32}$/);
    expect(request.headers['OpenAI-Safety-Identifier']).not.toContain('u1');
    expect(created).toMatchObject({ providerSessionId: 'live_1', sdp: 'answer', model: 'gpt-live-1', voice: 'cedar' });
  });

  it('accepts only a listed model, and GPT-Live only on its own route', () => {
    expect(sessionRequest({ threadId: 't1', model: 'gpt-realtime-2.1' })).toEqual({ threadId: 't1', model: 'gpt-realtime-2.1' });
    // the original model is no longer offered
    expect(() => sessionRequest({ model: 'gpt-realtime' as never })).toThrow(BadRequestException);
    expect(sessionRequest({})).toEqual({});
    expect(() => sessionRequest({ model: 'gpt-4o' as never })).toThrow(BadRequestException);
    expect(() => sessionRequest({ model: 'gpt-live-1' })).toThrow(/does not run on a Realtime session/);
  });
});
