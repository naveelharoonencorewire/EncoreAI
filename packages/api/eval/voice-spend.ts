import type { RealtimeUsage } from '@nudge/shared';
import { priceTurn } from '../src/common/realtime-pricing';
import type { RealtimeRates } from '../src/common/realtime-pricing';

// what a voice eval run spends: the realtime model's tokens from each response.done, and every other model call read off the api's own answer

export interface ModelUse {
  calls: number;
  input: number;
  cached: number;
  output: number;
  searches: number;
}

export interface Spend {
  realtime: RealtimeUsage;
  responses: number;
  models: Record<string, ModelUse>;
  // calls whose answer carried no usage to read, a streamed one or a body that would not parse
  unread: number;
}

interface RawRealtimeUsage {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  input_token_details?: { cached_tokens?: number; text_tokens?: number; audio_tokens?: number };
  output_token_details?: { text_tokens?: number; audio_tokens?: number };
}

interface RawApiAnswer {
  model?: string;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    input_tokens?: number;
    output_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    input_tokens_details?: { cached_tokens?: number };
  };
  output?: Array<{ type?: string }>;
}

export function emptySpend(): Spend {
  return {
    realtime: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedInputTokens: 0,
      inputTextTokens: 0,
      inputAudioTokens: 0,
      outputTextTokens: 0,
      outputAudioTokens: 0,
    },
    responses: 0,
    models: {},
    unread: 0,
  };
}

export function addRealtime(s: Spend, raw: RawRealtimeUsage | undefined): void {
  if (!raw) return;
  const r = s.realtime;
  s.responses++;
  r.inputTokens += raw.input_tokens ?? 0;
  r.outputTokens += raw.output_tokens ?? 0;
  r.totalTokens += raw.total_tokens ?? 0;
  r.cachedInputTokens += raw.input_token_details?.cached_tokens ?? 0;
  r.inputTextTokens += raw.input_token_details?.text_tokens ?? 0;
  r.inputAudioTokens += raw.input_token_details?.audio_tokens ?? 0;
  r.outputTextTokens += raw.output_token_details?.text_tokens ?? 0;
  r.outputAudioTokens += raw.output_token_details?.audio_tokens ?? 0;
}

function use(s: Spend, model: string): ModelUse {
  s.models[model] ??= { calls: 0, input: 0, cached: 0, output: 0, searches: 0 };
  return s.models[model];
}

// a chat completion names its tokens prompt and completion, the responses api input and output
export function addApiAnswer(s: Spend, body: unknown): void {
  const b = (body ?? {}) as RawApiAnswer;
  if (!b.usage) {
    s.unread++;
    return;
  }
  const m = use(s, b.model ?? 'unknown');
  m.calls++;
  m.input += b.usage.prompt_tokens ?? b.usage.input_tokens ?? 0;
  m.output += b.usage.completion_tokens ?? b.usage.output_tokens ?? 0;
  m.cached += b.usage.prompt_tokens_details?.cached_tokens ?? b.usage.input_tokens_details?.cached_tokens ?? 0;
  m.searches += (b.output ?? []).filter((o) => o.type === 'web_search_call').length;
}

export function addSpend(into: Spend, from: Spend): void {
  const r = into.realtime;
  for (const k of Object.keys(r) as Array<keyof RealtimeUsage>) r[k] = (r[k] ?? 0) + (from.realtime[k] ?? 0);
  into.responses += from.responses;
  into.unread += from.unread;
  for (const [model, u] of Object.entries(from.models)) {
    const m = use(into, model);
    m.calls += u.calls;
    m.input += u.input;
    m.cached += u.cached;
    m.output += u.output;
    m.searches += u.searches;
  }
}

const n = (x: number): string => x.toLocaleString('en-US');

// only the realtime side is priced, at the realtime model's published rates in realtime-pricing.ts
export function describeSpend(s: Spend, rates: RealtimeRates | null): string {
  const r = s.realtime;
  const priced = rates ? priceTurn(r, rates) : null;
  const cost = priced ? `, $${priced.totalCost.toFixed(4)}` : '';
  const parts = [
    `realtime ${n(r.inputTokens)} in (${n(r.cachedInputTokens)} cached), ${n(r.outputTokens)} out over ${s.responses} responses${cost}`,
  ];
  for (const [model, u] of Object.entries(s.models).sort(([a], [b]) => a.localeCompare(b)))
    parts.push(
      `${model} ${u.calls} ${u.calls === 1 ? 'call' : 'calls'}${u.searches ? `, ${u.searches} ${u.searches === 1 ? 'search' : 'searches'}` : ''}, ${n(u.input)} in (${n(u.cached)} cached), ${n(u.output)} out`,
    );
  if (s.unread) parts.push(`${s.unread} ${s.unread === 1 ? 'call' : 'calls'} with no usage to read`);
  return parts.join('; ');
}
