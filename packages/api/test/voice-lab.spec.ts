import { describe, expect, it, vi } from 'vitest';
import { HttpException, NotFoundException } from '@nestjs/common';
import {
  VOICE_LAB_LINES,
  VOICE_LAB_OPENINGS,
  VOICE_LAB_TONES,
  voiceLabDefaults,
  voiceLabJson,
  voiceLabPresets,
  voiceLabSettings,
  VOICE_SPEED_MAX,
  VOICE_TONE,
} from '@nudge/shared';
import { VoiceLab, voiceLabAllows, voiceLabHosts } from '../src/voice-lab/voice-lab.service';
import type { VoiceLabOptions } from '../src/voice-lab/voice-lab.service';
import { scopeFromToken } from '../src/auth/permission';

// the voice tests page mints a realtime session per play or chat, and only where NUDGE_VOICE_LAB is on or names the host

const scope = scopeFromToken('dana');

function lab(over: Partial<VoiceLabOptions> = {}): { lab: VoiceLab; sent: Record<string, unknown>[] } {
  const sent: Record<string, unknown>[] = [];
  const fetcher = vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({ value: 'ek_test' }), { status: 200 });
  }) as unknown as typeof fetch;
  return {
    lab: new VoiceLab({
      hosts: 'any',
      apiKey: 'sk-test',
      model: 'gpt-realtime-2.1',
      transcribeModel: 'gpt-transcribe',
      voice: 'echo',
      speed: 1.15,
      dailyCap: 3,
      fetcher,
      ...over,
    }),
    sent,
  };
}

const session = (body: Record<string, unknown>) => (body.session as Record<string, unknown>) ?? {};
const audio = (body: Record<string, unknown>) => session(body).audio as { input: Record<string, unknown>; output: Record<string, unknown> };

describe('the voice tests page is off unless switched on', () => {
  it('says it is off and refuses a session', async () => {
    const { lab: off } = lab({ hosts: [] });
    expect(off.config(scope).enabled).toBe(false);
    expect(off.config(scope).voices).toEqual([]);
    await expect(off.session(scope, { mode: 'read', settings: voiceLabDefaults() })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads NUDGE_VOICE_LAB as on, off or a list of host names', () => {
    expect(voiceLabHosts('on')).toBe('any');
    expect(voiceLabHosts(' ON ')).toBe('any');
    expect(voiceLabHosts(undefined)).toEqual([]);
    expect(voiceLabHosts('')).toEqual([]);
    expect(voiceLabHosts('off')).toEqual([]);
    expect(voiceLabHosts('Nudge-QA-Voice-Tests.idea4industry.com, localhost:4711,')).toEqual([
      'nudge-qa-voice-tests.idea4industry.com',
      'localhost',
    ]);
  });

  it('is on at a listed host whatever its case or port, and off at any other', async () => {
    const { lab: l } = lab({ hosts: voiceLabHosts('nudge-qa-voice-tests.idea4industry.com') });
    expect(l.config(scope, 'nudge-qa-voice-tests.idea4industry.com').enabled).toBe(true);
    expect(l.config(scope, 'NUDGE-QA-VOICE-TESTS.idea4industry.com:443').enabled).toBe(true);
    expect(l.config(scope, 'nudge-qa.idea4industry.com').enabled).toBe(false);
    expect(l.config(scope, 'nudge.idea4industry.com').enabled).toBe(false);
    expect(l.config(scope, 'voice-tests.idea4industry.com.evil.example').enabled).toBe(false);
    expect(l.config(scope, undefined).enabled).toBe(false);
    expect(l.config(scope).enabled).toBe(false);
    await expect(l.session(scope, { mode: 'read', settings: voiceLabDefaults() }, 'nudge-qa.idea4industry.com')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      l.session(scope, { mode: 'read', settings: voiceLabDefaults() }, 'nudge-qa-voice-tests.idea4industry.com'),
    ).resolves.toMatchObject({
      clientSecret: 'ek_test',
    });
  });

  it('is on at any host when switched on', () => {
    expect(voiceLabAllows('any', 'anything.example')).toBe(true);
    expect(voiceLabAllows('any', undefined)).toBe(true);
    expect(voiceLabAllows([], 'localhost')).toBe(false);
  });

  it('offers the realtime voices and starts from the voice the box runs', () => {
    const c = lab({ voice: 'cedar', speed: 1.2 }).lab.config(scope);
    expect(c.enabled).toBe(true);
    expect(c.voices).toContain('marin');
    expect(c.voices).not.toContain('nova');
    expect(c.defaults.voice).toBe('cedar');
    expect(c.defaults.speed).toBe(1.2);
  });
});

describe('a session carries the chosen settings', () => {
  it('reads a line in the chosen voice, speed and tone, listening to nothing', async () => {
    const { lab: l, sent } = lab();
    const out = await l.session(scope, {
      mode: 'read',
      settings: { ...voiceLabDefaults(), voice: 'marin', speed: 1.3, tone: 'Warm and upbeat.' },
    });
    expect(out.clientSecret).toBe('ek_test');
    expect(audio(sent[0]).output).toEqual({ voice: 'marin', speed: 1.3 });
    expect(audio(sent[0]).input).toEqual({ turn_detection: null });
    expect(String(session(sent[0]).instructions)).toContain('How to sound: Warm and upbeat.');
  });

  it('holds a chat with the chosen pause, sensitivity and noise setting', async () => {
    const { lab: l, sent } = lab();
    await l.session(scope, { mode: 'talk', settings: { ...voiceLabDefaults(), pause: 900, sensitivity: 0.8, noise: 'far_field' } });
    const input = audio(sent[0]).input as { turn_detection: Record<string, unknown>; noise_reduction: Record<string, unknown> };
    expect(input.turn_detection.silence_duration_ms).toBe(900);
    expect(input.turn_detection.threshold).toBe(0.8);
    expect(input.noise_reduction).toEqual({ type: 'far_field' });
    expect(String(session(sent[0]).instructions)).toContain('you hold no figures');
  });

  it('pulls a setting out of range back into it and keeps the default for an unknown voice', async () => {
    const { lab: l, sent } = lab();
    await l.session(scope, { mode: 'read', settings: { ...voiceLabDefaults(), voice: 'nova', speed: 9 } });
    expect(audio(sent[0]).output).toEqual({ voice: 'echo', speed: VOICE_SPEED_MAX });
  });
});

describe('each login has a daily allowance', () => {
  it('refuses once the day is used up and starts again the next day', async () => {
    let now = new Date('2026-11-09T10:00:00Z');
    const { lab: l } = lab({ now: () => now });
    for (let i = 0; i < 3; i += 1) await l.session(scope, { mode: 'read', settings: voiceLabDefaults() });
    expect(l.config(scope).left).toBe(0);
    await expect(l.session(scope, { mode: 'read', settings: voiceLabDefaults() })).rejects.toMatchObject({ status: 429 });
    expect(l.config(scopeFromToken('marcus')).left).toBe(3);
    now = new Date('2026-11-10T00:01:00Z');
    expect(l.config(scope).left).toBe(3);
  });

  it("doesn't count a session OpenAI refused", async () => {
    const fetcher = vi.fn(async () => new Response('nope', { status: 500 })) as unknown as typeof fetch;
    const { lab: l } = lab({ fetcher });
    await expect(l.session(scope, { mode: 'read', settings: voiceLabDefaults() })).rejects.toBeInstanceOf(HttpException);
    expect(l.config(scope).left).toBe(3);
  });
});

describe('presets and fill chips', () => {
  it('start from how Nudge sounds now, and every other preset is a voice and speed the page takes', () => {
    const defaults = voiceLabDefaults('echo', 1.15);
    const presets = voiceLabPresets(defaults);
    expect(presets[0]).toEqual({ label: 'Nudge now', voice: 'echo', speed: 1.15, tone: VOICE_TONE });
    for (const p of presets)
      expect(voiceLabSettings({ voice: p.voice, speed: p.speed }, defaults)).toMatchObject({ voice: p.voice, speed: p.speed });
    expect(new Set(presets.map((p) => p.label)).size).toBe(presets.length);
  });

  it('offer no tone, the usual opening and a way to wait, and keep their wording plain', () => {
    expect(VOICE_LAB_TONES.some((f) => f.text === '')).toBe(true);
    expect(VOICE_LAB_OPENINGS.some((f) => f.text === '')).toBe(true);
    expect(VOICE_LAB_OPENINGS[0].text).toBe(voiceLabDefaults().greeting);
    expect(VOICE_LAB_LINES[0].text).toBe(voiceLabDefaults().line);
    for (const f of [...VOICE_LAB_TONES, ...VOICE_LAB_LINES, ...VOICE_LAB_OPENINGS]) {
      expect(f.label + f.text).not.toMatch(/[\u2013\u2014\u2018\u2019\u201c\u201d]/);
      expect(f.label).not.toMatch(/\w-\w/);
      expect(f.text.length).toBeLessThanOrEqual(2000);
    }
  });
});

describe('settings shared as JSON', () => {
  it('come back the same through Copy settings and a paste', () => {
    const mine = {
      ...voiceLabDefaults(),
      voice: 'ballad',
      speed: 1.05,
      tone: 'Calm.',
      pause: 800,
      sensitivity: 0.7,
      noise: 'far_field' as const,
    };
    const copied = JSON.parse(voiceLabJson(mine)) as Record<string, unknown>;
    expect(voiceLabSettings(copied)).toEqual(mine);
    expect(copied.box).toEqual({ NUDGE_REALTIME_VOICE: 'ballad', NUDGE_VOICE_SPEED: '1.05' });
  });

  it('ignore what is not a setting', () => {
    expect(voiceLabSettings('not json at all')).toEqual(voiceLabDefaults());
    expect(voiceLabSettings({ pause: 'slow', noise: 'loud' })).toEqual(voiceLabDefaults());
  });
});
