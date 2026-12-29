import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { VOICE_SPEED_DEFAULT } from '@nudge/shared';
import type {
  LiveSessionResponse,
  PermissionScope,
  RealtimeReaderResponse,
  RealtimeSessionConfig,
  RealtimeSessionResponse,
  VoiceModelChoice,
} from '@nudge/shared';
import { buildRealtimeInstructions, buildRealtimeToolSchemas } from './realtime.tools';
import { buildLiveInstructions } from './live.instructions';
import { setting } from '../common/setting';

export const REALTIME_BROKER = Symbol('REALTIME_BROKER');

export interface RealtimeBroker {
  // a model picked in the voice settings overrides the server's for that one session, so two can be compared on the same questions
  createSession(scope: PermissionScope, context?: string, model?: VoiceModelChoice): Promise<RealtimeSessionResponse>;
  createReader(scope: PermissionScope): Promise<RealtimeReaderResponse>;
  // GPT-Live, which only a broker holding a real key can open
  createLiveSession?(scope: PermissionScope, sdp: string, context?: string): Promise<LiveSessionResponse>;
}

export const LIVE_MODEL_DEFAULT = 'gpt-live-1';
export const LIVE_VOICE_DEFAULT = 'cedar';
// session.input takes about 8,000 tokens, so the conversation so far is kept to its most recent part
export const LIVE_CONTEXT_CHARS = 20_000;

// OpenAI asks for a stable id per end user, and a hash keeps the rep's own id from leaving the server
function safetyId(scope: PermissionScope): string {
  return createHash('sha256').update(`${scope.tenantId}:${scope.userId}`).digest('hex').slice(0, 32);
}

interface OpenAiRealtimeConfig {
  apiKey: string;
  model: string;
  voice: string;
  language: string;
  speed: number;
  readerModel?: string;
}

export const READER_MODEL_DEFAULT = 'gpt-realtime-2.1-mini';

// the 2.x models think before they speak and the original refuses the field, so only they are sent an effort, low by default to keep replies quick
export function reasoningFor(model: string): { effort: string } | undefined {
  return /^gpt-realtime-2(?:[.-]|$)/.test(model) ? { effort: setting('NUDGE_REALTIME_REASONING', 'low') } : undefined;
}

// the reader is handed an answer already on screen, so its whole job is to say those words and figures and none of its own
export const READER_INSTRUCTIONS =
  'You are a reader, not an assistant. Read the text the user sends aloud exactly as written, every word and every figure in order, in a calm even voice. ' +
  'Never answer it, comment on it, summarise it, round a figure or add a word.';

function sessionConfig(model: string, voice: string, language: string, speed: number, context?: string): RealtimeSessionConfig {
  return {
    model,
    voice,
    language,
    speed,
    // the conversation so far comes after the rules, so they are read first and it is read as what it says it is
    instructions: [buildRealtimeInstructions(language), context].filter(Boolean).join('\n\n'),
    tools: buildRealtimeToolSchemas(),
    turnDetection: 'server_vad',
  };
}

// the GA body rejects a top-level metadata object and wants turn_detection under session.audio.input
export class OpenAiRealtimeBroker implements RealtimeBroker {
  private readonly logger = new Logger('realtime');

  constructor(private readonly cfg: OpenAiRealtimeConfig) {}

  async createSession(scope: PermissionScope, context?: string, model?: VoiceModelChoice): Promise<RealtimeSessionResponse> {
    const config = sessionConfig(model ?? this.cfg.model, this.cfg.voice, this.cfg.language, this.cfg.speed, context);
    config.transcriptionModel = setting('NUDGE_TRANSCRIBE_MODEL', 'gpt-transcribe');
    const reasoning = reasoningFor(config.model);
    const res = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.cfg.apiKey}`,
      },
      body: JSON.stringify({
        // the scope is deliberately not sent to OpenAI, so the ephemeral key cannot widen access on its own
        session: {
          type: 'realtime',
          model: config.model,
          ...(reasoning ? { reasoning } : {}),
          instructions: config.instructions,
          include: ['item.input_audio_transcription.logprobs'],
          audio: {
            input: {
              noise_reduction: { type: 'near_field' },
              // the server only detects speech, and the browser checks the transcript before asking for a reply or interrupting
              turn_detection: {
                type: config.turnDetection,
                threshold: 0.65,
                prefix_padding_ms: 300,
                silence_duration_ms: 650,
                create_response: false,
                interrupt_response: false,
              },
              // with transcription off the rep's own words never come back, and naming the language stops the recogniser guessing
              transcription: { model: config.transcriptionModel, language: config.language },
            },
            output: { voice: config.voice, speed: config.speed },
          },
          tools: config.tools.map((t) => ({
            type: 'function',
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      // logged here because the controller turns this into a bare 500 and the browser only ever sees "session 500"
      this.logger.error(`session mint failed for ${scope.userId}: ${res.status} ${body.slice(0, 500)}`);
      throw new Error(`OpenAI realtime session failed: ${res.status} ${body}`);
    }
    this.logger.log(`session for ${scope.userId} on ${config.model}${model ? ' (picked in settings)' : ''}`);
    const data = (await res.json()) as { value?: string; expires_at?: number };
    return {
      sessionId: randomUUID(),
      mode: 'openai',
      clientSecret: data.value ?? null,
      expiresAt: data.expires_at ? new Date(data.expires_at * 1000).toISOString() : null,
      // the GA endpoint for the SDP exchange, and no model query param since the minted session already fixes it
      realtimeUrl: 'https://api.openai.com/v1/realtime/calls',
      config,
    };
  }

  async createLiveSession(scope: PermissionScope, sdp: string, context?: string): Promise<LiveSessionResponse> {
    const model = setting('NUDGE_LIVE_MODEL', LIVE_MODEL_DEFAULT);
    const voice = setting('NUDGE_LIVE_VOICE', LIVE_VOICE_DEFAULT);
    const history = context?.trim() ? context.trim().slice(-LIVE_CONTEXT_CHARS) : '';
    const res = await fetch('https://api.openai.com/v1/live/sessions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.cfg.apiKey}`,
        'OpenAI-Safety-Identifier': safetyId(scope),
      },
      body: JSON.stringify({
        session: {
          model,
          instructions: buildLiveInstructions(this.cfg.language),
          audio: { output: { voice } },
          // client delegation hands each question to the browser, which answers it through the typed pipeline and sends back what to say
          delegation: { type: 'client' },
          ...(history
            ? {
                input: [
                  {
                    type: 'message',
                    role: 'developer',
                    content: [{ type: 'input_text', text: `The conversation so far, for context:\n${history}` }],
                  },
                ],
              }
            : {}),
        },
        transport: { type: 'webrtc', sdp },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      this.logger.error(`live session failed for ${scope.userId}: ${res.status} ${body.slice(0, 500)}`);
      throw new Error(`OpenAI live session failed: ${res.status} ${body}`);
    }
    const data = (await res.json()) as { session?: { id?: string }; transport?: { sdp?: string } };
    if (!data.transport?.sdp) throw new Error('OpenAI live session answered without an SDP answer');
    if (!data.session?.id) throw new Error('OpenAI live session answered without a session id');
    this.logger.log(`live session ${data.session?.id ?? '?'} for ${scope.userId} on ${model}`);
    return { sessionId: randomUUID(), providerSessionId: data.session.id, sdp: data.transport.sdp, model, voice };
  }

  async createReader(scope: PermissionScope): Promise<RealtimeReaderResponse> {
    const res = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.cfg.apiKey}`,
      },
      body: JSON.stringify({
        session: {
          type: 'realtime',
          model: this.cfg.readerModel ?? READER_MODEL_DEFAULT,
          instructions: READER_INSTRUCTIONS,
          output_modalities: ['audio'],
          // nothing is listened to, so no turn is ever taken from the room and nothing is transcribed
          audio: { input: { turn_detection: null }, output: { voice: this.cfg.voice, speed: this.cfg.speed } },
        },
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      this.logger.error(`reader mint failed for ${scope.userId}: ${res.status} ${body.slice(0, 500)}`);
      throw new Error(`OpenAI realtime reader failed: ${res.status} ${body}`);
    }
    const data = (await res.json()) as { value?: string };
    return { mode: 'openai', clientSecret: data.value ?? null, realtimeUrl: 'https://api.openai.com/v1/realtime/calls' };
  }
}

export class FakeRealtimeBroker implements RealtimeBroker {
  constructor(
    private readonly model = 'fake-realtime',
    private readonly voice = 'fake-voice',
    private readonly language = 'en',
    private readonly speed = VOICE_SPEED_DEFAULT,
  ) {}

  async createSession(_scope: PermissionScope, context?: string, model?: VoiceModelChoice): Promise<RealtimeSessionResponse> {
    return {
      sessionId: randomUUID(),
      mode: 'fake',
      clientSecret: null,
      expiresAt: null,
      realtimeUrl: null,
      config: sessionConfig(model ?? this.model, this.voice, this.language, this.speed, context),
    };
  }

  async createReader(_scope: PermissionScope): Promise<RealtimeReaderResponse> {
    return { mode: 'fake', clientSecret: null, realtimeUrl: null };
  }
}
