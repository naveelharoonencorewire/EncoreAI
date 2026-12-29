import { BadRequestException } from '@nestjs/common';
import type {
  RealtimeDiagnosticLine,
  RealtimeDiagnosticsRequest,
  RealtimeToolCallRequest,
  RealtimeTranscriptRequest,
  RealtimeTurnReport,
  LiveUsageReport,
  RealtimeUsageManifest,
} from '@nudge/shared';

// far above the longest answer written on screen, which is the longest line the page ever sends
export const VOICE_TEXT_MAX = 20_000;
const ID_MAX = 200;
const NAME_MAX = 100;
const SOURCES_MAX = 50;
const ARGUMENTS_MAX = 40;

const ROLES = new Set(['user', 'assistant']);
const SOURCES = new Set(['speech_recognition', 'typed', 'tts', 'realtime_model', 'on_screen']);
const LEVELS = new Set(['debug', 'info', 'warn', 'error']);

type Fields = Record<string, unknown>;

function refuse(what: string): never {
  throw new BadRequestException(`Invalid ${what}`);
}

function fields(value: unknown, what: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) refuse(what);
  return value as Fields;
}

function text(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string' || value.length > max) refuse(what);
  return value;
}

function id(value: unknown, what: string): string {
  const s = text(value, what, ID_MAX);
  if (!s.trim()) refuse(what);
  return s;
}

function optionalText(value: unknown, what: string, max: number): void {
  if (value !== undefined && value !== null) text(value, what, max);
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) refuse(what);
  return value;
}

export function transcriptBody(body: unknown): RealtimeTranscriptRequest {
  const b = fields(body, 'transcript');
  id(b.sessionId, 'sessionId');
  if (typeof b.role !== 'string' || !ROLES.has(b.role)) refuse('role');
  text(b.text, 'text', VOICE_TEXT_MAX);
  if (typeof b.source !== 'string' || !SOURCES.has(b.source)) refuse('source');
  if (b.sources !== undefined && b.sources !== null) {
    const sources = list(b.sources, 'sources');
    if (sources.length > SOURCES_MAX) refuse('sources');
    for (const s of sources) {
      const source = fields(s, 'sources');
      text(source.name, 'sources', VOICE_TEXT_MAX);
      text(source.url, 'sources', VOICE_TEXT_MAX);
    }
  }
  optionalText(b.basis, 'basis', VOICE_TEXT_MAX);
  return b as unknown as RealtimeTranscriptRequest;
}

// the arguments are the model's, read from flat schemas, so anything but a plain value in them is not a call the page would send
export function toolCallBody(body: unknown): RealtimeToolCallRequest {
  const b = fields(body, 'tool call');
  id(b.sessionId, 'sessionId');
  id(b.callId, 'callId');
  id(b.name, 'name');
  text(b.name, 'name', NAME_MAX);
  optionalText(b.turnId, 'turnId', ID_MAX);
  optionalText(b.exchangeId, 'exchangeId', ID_MAX);
  const args = b.arguments === undefined || b.arguments === null ? {} : fields(b.arguments, 'arguments');
  const entries = Object.entries(args);
  if (entries.length > ARGUMENTS_MAX) refuse('arguments');
  for (const [, value] of entries) {
    if (typeof value === 'string') text(value, 'arguments', VOICE_TEXT_MAX);
    else if (value !== null && typeof value !== 'number' && typeof value !== 'boolean') refuse('arguments');
  }
  return { ...b, arguments: args } as unknown as RealtimeToolCallRequest;
}

export function diagnosticsBody(body: unknown): RealtimeDiagnosticsRequest {
  const b = fields(body, 'diagnostics');
  const sessionId = id(b.sessionId, 'sessionId');
  const lines = list(b.lines, 'lines').map((value): RealtimeDiagnosticLine => {
    const line = fields(value, 'lines');
    text(line.at, 'lines', ID_MAX);
    if (typeof line.level !== 'string' || !LEVELS.has(line.level)) refuse('lines');
    text(line.scope, 'lines', NAME_MAX);
    text(line.message, 'lines', VOICE_TEXT_MAX);
    return line as unknown as RealtimeDiagnosticLine;
  });
  return { sessionId, lines };
}

export function turnBody(body: unknown): RealtimeTurnReport {
  const b = fields(body, 'turn');
  id(b.turnId, 'turnId');
  id(b.sessionId, 'sessionId');
  if (b.purpose !== undefined && b.purpose !== 'heads_up' && b.purpose !== 'transcription')
    throw new BadRequestException('invalid turn purpose');
  optionalText(b.exchangeId, 'exchangeId', ID_MAX);
  optionalText(b.model, 'model', NAME_MAX);
  optionalText(b.status, 'status', NAME_MAX);
  for (const key of ['failure', 'heard', 'said'] as const) optionalText(b[key], key, VOICE_TEXT_MAX);
  for (const call of list(b.toolCalls, 'toolCalls')) {
    const c = fields(call, 'toolCalls');
    text(c.callId, 'toolCalls', ID_MAX);
    text(c.name, 'toolCalls', NAME_MAX);
  }
  list(b.rateLimits, 'rateLimits');
  if (b.usage !== undefined && b.usage !== null) {
    const usage = fields(b.usage, 'usage');
    for (const key of [
      'inputTokens',
      'outputTokens',
      'totalTokens',
      'cachedInputTokens',
      'inputTextTokens',
      'inputAudioTokens',
      'outputTextTokens',
      'outputAudioTokens',
    ]) {
      if (!Number.isSafeInteger(usage[key]) || (usage[key] as number) < 0) refuse(`usage.${key}`);
    }
    for (const key of ['cachedInputTextTokens', 'cachedInputAudioTokens', 'cachedInputImageTokens', 'inputImageTokens']) {
      if (usage[key] !== undefined && (!Number.isSafeInteger(usage[key]) || (usage[key] as number) < 0)) refuse(`usage.${key}`);
    }
    if (
      usage.audioSeconds !== undefined &&
      (typeof usage.audioSeconds !== 'number' || !Number.isFinite(usage.audioSeconds) || usage.audioSeconds < 0)
    )
      refuse('usage.audioSeconds');
  }
  return b as unknown as RealtimeTurnReport;
}

export function usageManifestBody(body: unknown): RealtimeUsageManifest {
  const b = fields(body, 'usage manifest');
  for (const key of ['turnIds', 'transcriptionIds']) {
    if (!Array.isArray(b[key]) || (b[key] as unknown[]).length > 2000) refuse(key);
    for (const value of b[key] as unknown[]) id(value, key);
  }
  if (typeof b.final !== 'boolean') refuse('final');
  return { turnIds: b.turnIds as string[], transcriptionIds: b.transcriptionIds as string[], final: b.final as boolean };
}

export function liveUsageBody(body: unknown): LiveUsageReport {
  const b = fields(body, 'live usage');
  const sessionId = id(b.sessionId, 'sessionId');
  if (typeof b.seconds !== 'number' || !Number.isFinite(b.seconds) || b.seconds < 0 || b.seconds > 7_200) refuse('seconds');
  if (typeof b.final !== 'boolean') refuse('final');
  return { sessionId, seconds: b.seconds, final: b.final };
}
