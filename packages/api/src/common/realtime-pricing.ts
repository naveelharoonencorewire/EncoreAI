import type { RealtimeUsage } from '@nudge/shared';
import type { LlmCall } from './llm-call-log';

// rates are dollars per million tokens, which is the unit OpenAI publishes
export interface RealtimeRates {
  inputText: number;
  inputAudio: number;
  cachedInput: number;
  outputText: number;
  outputAudio: number;
}

const PER_MILLION = 1_000_000;

// OpenAI's published GPT-Live rate, so a deployment without the setting (compose passes it blank) still prices sessions
export const LIVE_PRICE_PER_MINUTE_DEFAULT = 0.05;

// unset or blank uses the published rate; an unreadable value stays unpriced and is flagged, rather than guessed
export function liveRateFrom(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = (env.NUDGE_LIVE_PRICE_PER_MINUTE ?? '').trim();
  if (!raw) return LIVE_PRICE_PER_MINUTE_DEFAULT;
  const rate = Number(raw);
  return Number.isFinite(rate) && rate >= 0 ? rate : null;
}

// USD per million tokens, checked against https://developers.openai.com/api/docs/models/gpt-realtime-2.1
export const REALTIME_PRICE_VERSION = 'openai-2026-11-17-billing-v2';
export function billsCacheWrites(model: string): boolean {
  return /^gpt-5\.6-(?:sol|luna)(?:-|$)/.test(model);
}
export function ratesFor(model: string | null): RealtimeRates | null {
  if (model === 'gpt-realtime-2.1') return { inputText: 4, inputAudio: 32, cachedInput: 0.4, outputText: 24, outputAudio: 64 };
  if (model === 'gpt-realtime') return { inputText: 4, inputAudio: 32, cachedInput: 0.4, outputText: 16, outputAudio: 64 };
  if (model === 'gpt-5.4-mini' || model === 'gpt-5.4-mini-2026-03-17')
    return { inputText: 0.75, inputAudio: 0, cachedInput: 0.075, outputText: 4.5, outputAudio: 0 };
  if (model === 'gpt-5.4' || model === 'gpt-5.4-2026-03-05')
    return { inputText: 2.5, inputAudio: 0, cachedInput: 0.25, outputText: 15, outputAudio: 0 };
  // research (NUDGE_RESEARCH_MODEL); OpenAI's promotional rate through 2026-11-30: https://developers.openai.com/api/docs/models/gpt-5.6-sol
  if (model === 'gpt-5.6-sol' || (model !== null && /^gpt-5\.6-sol-\d{4}-\d{2}-\d{2}$/.test(model)))
    return { inputText: 4, inputAudio: 0, cachedInput: 0.4, outputText: 20, outputAudio: 0 };
  // the default research model: https://developers.openai.com/api/docs/models/gpt-5.6-luna
  if (model === 'gpt-5.6-luna' || (model !== null && /^gpt-5\.6-luna-\d{4}-\d{2}-\d{2}$/.test(model)))
    return { inputText: 0.2, inputAudio: 0, cachedInput: 0.02, outputText: 1.2, outputAudio: 0 };
  return null;
}

export interface RealtimeCost {
  rates?: RealtimeRates;
  cacheWriteRates?: { ttl30m: number; ttl12h: number };
  pricePerMinute?: number;
  inputCost: number;
  outputCost: number;
  totalCost: number;
  detail: {
    inputTextTokens: number;
    inputAudioTokens: number;
    cachedInputTokens: number;
    cachedInputTextTokens: number;
    cachedInputAudioTokens: number;
    inputText: number;
    inputAudio: number;
    cachedInput: number;
    outputText: number;
    outputAudio: number;
    cacheWrite30mTokens?: number;
    cacheWrite12hTokens?: number;
    cacheWrite30m?: number;
    cacheWrite12h?: number;
  };
}

// Cached tokens remain in their modality totals; subtract each cached component before applying full rates.
export function priceTurn(usage: RealtimeUsage, rates: RealtimeRates): RealtimeCost | null {
  const counts = [
    usage.inputTokens,
    usage.outputTokens,
    usage.totalTokens,
    usage.cachedInputTokens,
    usage.inputTextTokens,
    usage.inputAudioTokens,
    usage.outputTextTokens,
    usage.outputAudioTokens,
  ];
  if (
    counts.some((n) => !Number.isSafeInteger(n) || n < 0) ||
    (usage.inputImageTokens ?? 0) !== 0 ||
    (usage.cachedInputImageTokens ?? 0) !== 0
  )
    return null;
  if (
    usage.inputTokens !== usage.inputTextTokens + usage.inputAudioTokens ||
    usage.outputTokens !== usage.outputTextTokens + usage.outputAudioTokens ||
    usage.totalTokens !== usage.inputTokens + usage.outputTokens
  )
    return null;
  const cached = usage.cachedInputTokens;
  // Legacy audio reports without the cache split cannot be priced accurately.
  const cachedText =
    usage.cachedInputTextTokens ??
    (usage.cachedInputAudioTokens !== undefined
      ? cached - usage.cachedInputAudioTokens
      : cached === 0
        ? 0
        : usage.inputAudioTokens === 0
          ? cached
          : NaN);
  const cachedAudio = usage.cachedInputAudioTokens ?? cached - cachedText;
  if (
    ![cachedText, cachedAudio].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    cachedText + cachedAudio !== cached ||
    cachedText > usage.inputTextTokens ||
    cachedAudio > usage.inputAudioTokens
  )
    return null;
  const text = usage.inputTextTokens - cachedText;
  const audio = usage.inputAudioTokens - cachedAudio;

  const inputText = (text / PER_MILLION) * rates.inputText;
  const inputAudio = (audio / PER_MILLION) * rates.inputAudio;
  const cachedInput = (cached / PER_MILLION) * rates.cachedInput;
  const outputText = (usage.outputTextTokens / PER_MILLION) * rates.outputText;
  const outputAudio = (usage.outputAudioTokens / PER_MILLION) * rates.outputAudio;

  const inputCost = inputText + inputAudio + cachedInput;
  const outputCost = outputText + outputAudio;
  return {
    rates,
    inputCost,
    outputCost,
    totalCost: inputCost + outputCost,
    detail: {
      inputTextTokens: text,
      inputAudioTokens: audio,
      cachedInputTokens: cached,
      cachedInputTextTokens: cachedText,
      cachedInputAudioTokens: cachedAudio,
      inputText,
      inputAudio,
      cachedInput,
      outputText,
      outputAudio,
    },
  };
}

export function costFor(model: string | null, usage: RealtimeUsage | null, rates = ratesFor(model)): RealtimeCost | null {
  if (!usage) return null;
  // Provider-reported duration, never wall-clock connection time: https://developers.openai.com/api/docs/models/gpt-transcribe
  if (
    model === 'gpt-transcribe' &&
    typeof usage.audioSeconds === 'number' &&
    Number.isFinite(usage.audioSeconds) &&
    usage.audioSeconds >= 0
  ) {
    const cost = (usage.audioSeconds / 60) * 0.0045;
    return {
      pricePerMinute: 0.0045,
      inputCost: cost,
      outputCost: 0,
      totalCost: cost,
      detail: {
        inputTextTokens: 0,
        inputAudioTokens: 0,
        cachedInputTokens: 0,
        cachedInputTextTokens: 0,
        cachedInputAudioTokens: 0,
        inputText: 0,
        inputAudio: cost,
        cachedInput: 0,
        outputText: 0,
        outputAudio: 0,
      },
    };
  }
  return rates ? priceTurn(usage, rates) : null;
}

// Standard API prices; research search calls are $10/1000 in addition to model tokens.
export function priceLlmCall(call: LlmCall): RealtimeCost | null {
  const baseRates = ratesFor(call.model);
  if (call.provider !== 'openai' || !baseRates || call.promptTokens === null || call.completionTokens === null || call.totalTokens === null)
    return null;
  const searches = call.webSearchCalls === undefined ? 0 : call.webSearchCalls;
  if (searches === null || !Number.isSafeInteger(searches) || searches < 0) return null;
  const billsWrites = billsCacheWrites(call.model);
  const longContext = (billsWrites || (/^gpt-5\.4(?:-|$)/.test(call.model) && !call.model.includes('mini'))) && call.promptTokens > 272_000;
  const rates = longContext
    ? { ...baseRates, inputText: baseRates.inputText * 2, cachedInput: baseRates.cachedInput * 2, outputText: baseRates.outputText * 1.5 }
    : baseRates;
  const cached = call.cachedPromptTokens ?? 0;
  const writes = billsWrites ? (call.cacheWriteTokens ?? NaN) : 0;
  const writes30m = billsWrites
    ? (call.cacheWrite30mTokens ?? (call.cacheWrite12hTokens !== undefined ? writes - call.cacheWrite12hTokens : writes === 0 ? 0 : NaN))
    : 0;
  const writes12h = billsWrites ? (call.cacheWrite12hTokens ?? writes - writes30m) : 0;
  if (
    ![writes, writes30m, writes12h].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    writes30m + writes12h !== writes ||
    cached + writes > call.promptTokens
  )
    return null;
  const cost = priceTurn(
    {
      inputTokens: call.promptTokens - writes,
      outputTokens: call.completionTokens,
      totalTokens: call.totalTokens - writes,
      cachedInputTokens: cached,
      cachedInputTextTokens: cached,
      cachedInputAudioTokens: 0,
      inputTextTokens: call.promptTokens - writes,
      inputAudioTokens: 0,
      outputTextTokens: call.completionTokens,
      outputAudioTokens: 0,
    },
    rates,
  );
  if (!cost) return null;
  // Writes replace ordinary input charges; never bill the same tokens at both rates.
  const cacheWriteRates = { ttl30m: rates.inputText * 1.25, ttl12h: rates.inputText * 2.5 };
  const write30mCost = (writes30m / PER_MILLION) * cacheWriteRates.ttl30m;
  const write12hCost = (writes12h / PER_MILLION) * cacheWriteRates.ttl12h;
  const fee = searches * 0.01;
  return {
    ...cost,
    inputCost: cost.inputCost + write30mCost + write12hCost + fee,
    totalCost: cost.totalCost + write30mCost + write12hCost + fee,
    ...(billsWrites
      ? {
          cacheWriteRates,
          detail: {
            ...cost.detail,
            cacheWrite30mTokens: writes30m,
            cacheWrite12hTokens: writes12h,
            cacheWrite30m: write30mCost,
            cacheWrite12h: write12hCost,
          },
        }
      : {}),
  };
}
