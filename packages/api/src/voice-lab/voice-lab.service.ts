import { HttpException, HttpStatus, Logger, NotFoundException } from '@nestjs/common';
import { VOICE_LAB_VOICES, voiceLabDefaults, voiceLabInstructions, voiceLabSettings } from '@nudge/shared';
import type { PermissionScope, VoiceLabConfig, VoiceLabSessionRequest, VoiceLabSessionResponse, VoiceLabSettings } from '@nudge/shared';

export const VOICE_LAB = Symbol('VOICE_LAB');

export const VOICE_LAB_DAILY_DEFAULT = 100;

// 'any' is on everywhere, a list is on only at those host names, and an empty list is off
export type VoiceLabHosts = 'any' | readonly string[];

// the host a request came in on, lowercased with any port taken off
export function voiceLabHostOf(header: string | undefined): string {
  return String(header ?? '')
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
}

// NUDGE_VOICE_LAB is on, off or unset, or host names separated by commas
export function voiceLabHosts(raw: string | undefined): VoiceLabHosts {
  const v = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (v === 'on') return 'any';
  if (!v || v === 'off') return [];
  return v.split(',').map(voiceLabHostOf).filter(Boolean);
}

export function voiceLabAllows(hosts: VoiceLabHosts, host: string | undefined): boolean {
  if (hosts === 'any') return true;
  const h = voiceLabHostOf(host);
  return h !== '' && hosts.includes(h);
}

export interface VoiceLabOptions {
  hosts: VoiceLabHosts;
  apiKey: string | null;
  model: string;
  transcribeModel: string;
  voice: string;
  speed: number;
  dailyCap: number;
  fetcher?: typeof fetch;
  now?: () => Date;
}

const CALLS_URL = 'https://api.openai.com/v1/realtime/calls';

// the voice tests page: each play or chat is a realtime session of its own, minted here so the API key never reaches the browser
export class VoiceLab {
  private readonly logger = new Logger('voice-lab');
  private day = '';
  private readonly used = new Map<string, number>();

  constructor(private readonly o: VoiceLabOptions) {}

  get enabled(): boolean {
    return this.o.hosts === 'any' || this.o.hosts.length > 0;
  }

  allows(host: string | undefined): boolean {
    return voiceLabAllows(this.o.hosts, host);
  }

  private defaults(): VoiceLabSettings {
    return voiceLabDefaults(this.o.voice, this.o.speed);
  }

  // counted per login per day in memory, so a restart starts everyone's count again
  private key(scope: PermissionScope): string {
    const today = (this.o.now?.() ?? new Date()).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.used.clear();
    }
    return `${scope.tenantId}|${scope.userId}`;
  }

  private left(scope: PermissionScope): number {
    return Math.max(0, this.o.dailyCap - (this.used.get(this.key(scope)) ?? 0));
  }

  config(scope: PermissionScope, host?: string): VoiceLabConfig {
    if (!this.allows(host)) return { enabled: false, model: '', voices: [], defaults: this.defaults(), dailyCap: 0, left: 0 };
    return {
      enabled: true,
      model: this.o.model,
      voices: [...VOICE_LAB_VOICES],
      defaults: this.defaults(),
      dailyCap: this.o.dailyCap,
      left: this.left(scope),
    };
  }

  async session(scope: PermissionScope, req: VoiceLabSessionRequest, host?: string): Promise<VoiceLabSessionResponse> {
    if (!this.allows(host)) throw new NotFoundException();
    const mode = req?.mode === 'talk' ? 'talk' : 'read';
    const settings = voiceLabSettings(req?.settings, this.defaults());
    const key = this.key(scope);
    if (this.left(scope) <= 0)
      throw new HttpException(
        `That's the ${this.o.dailyCap} voice tests for today on this login. It starts again tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.used.set(key, (this.used.get(key) ?? 0) + 1);
    if (!this.o.apiKey) return { clientSecret: null, realtimeUrl: null, model: this.o.model, settings, left: this.left(scope) };
    try {
      const clientSecret = await this.mint(mode, settings);
      return { clientSecret, realtimeUrl: CALLS_URL, model: this.o.model, settings, left: this.left(scope) };
    } catch (err) {
      // a session that never started isn't counted against the login
      this.used.set(key, Math.max(0, (this.used.get(key) ?? 1) - 1));
      this.logger.error(`voice test mint failed for ${scope.userId}: ${(err as Error).message}`);
      throw new HttpException('The voice test could not be started. Try again in a moment.', HttpStatus.BAD_GATEWAY);
    }
  }

  private async mint(mode: 'read' | 'talk', s: VoiceLabSettings): Promise<string> {
    const input =
      mode === 'talk'
        ? {
            noise_reduction: { type: s.noise },
            turn_detection: {
              type: 'server_vad',
              threshold: s.sensitivity,
              prefix_padding_ms: 300,
              silence_duration_ms: s.pause,
              create_response: true,
              interrupt_response: true,
            },
            transcription: { model: this.o.transcribeModel, language: 'en' },
          }
        : { turn_detection: null };
    const res = await (this.o.fetcher ?? fetch)('https://api.openai.com/v1/realtime/client_secrets', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.o.apiKey}` },
      body: JSON.stringify({
        session: {
          type: 'realtime',
          model: this.o.model,
          instructions: voiceLabInstructions(mode, s.tone),
          output_modalities: ['audio'],
          audio: { input, output: { voice: s.voice, speed: s.speed } },
        },
      }),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 400)}`);
    const value = (JSON.parse(body) as { value?: string }).value;
    if (!value) throw new Error('no client secret in the reply');
    return value;
  }
}
