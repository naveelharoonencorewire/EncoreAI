import type { LlmCall } from './llm-call-log';
import { priceLlmCall, REALTIME_PRICE_VERSION } from './realtime-pricing';

export interface BackendTally {
  calls: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  webSearchCalls: number;
  costUsd: number;
  callsWithoutUsage: number;
  unpricedModels: Set<string>;
}

export function emptyTally(): BackendTally {
  return {
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    webSearchCalls: 0,
    costUsd: 0,
    callsWithoutUsage: 0,
    unpricedModels: new Set(),
  };
}

// each backend call is priced the way a Realtime session prices it (cached input and search fees included), so the two totals compare
export function addCalls(tally: BackendTally, calls: LlmCall[]): void {
  for (const call of calls) {
    if (call.promptTokens === null || call.completionTokens === null || call.totalTokens === null) {
      tally.callsWithoutUsage += 1;
      continue;
    }
    tally.calls += 1;
    tally.inputTokens += call.promptTokens;
    tally.cachedInputTokens += call.cachedPromptTokens ?? 0;
    tally.outputTokens += call.completionTokens;
    tally.webSearchCalls += call.webSearchCalls ?? 0;
    const cost = priceLlmCall(call);
    if (cost) tally.costUsd += cost.totalCost;
    else tally.unpricedModels.add(call.model);
  }
}

const round = (n: number): number => Math.round(n * 1e8) / 1e8;

// the same completeness fields a Realtime session carries, plus the reasons a Live total is still short
export function liveCostSummary(voiceCostUsd: number | null, finalUsageConfirmed: boolean, tally: BackendTally, exportComplete: boolean) {
  const costGaps: string[] = [];
  if (!finalUsageConfirmed) costGaps.push('voice_usage_not_final');
  if (voiceCostUsd === null) costGaps.push('voice_unpriced');
  if (tally.callsWithoutUsage > 0) costGaps.push('backend_usage_missing');
  for (const model of tally.unpricedModels) costGaps.push(`backend_model_unpriced:${model}`);
  if (!exportComplete) costGaps.push('export_failed');
  const backendPriced = tally.callsWithoutUsage === 0 && tally.unpricedModels.size === 0;
  const pricingComplete = voiceCostUsd !== null && backendPriced;
  const usageComplete = finalUsageConfirmed && pricingComplete && exportComplete;
  return {
    pricingVersion: REALTIME_PRICE_VERSION,
    backendCalls: tally.calls,
    backendInputTokens: tally.inputTokens,
    backendCachedInputTokens: tally.cachedInputTokens,
    backendOutputTokens: tally.outputTokens,
    backendWebSearchCalls: tally.webSearchCalls,
    unpricedBackendModels: [...tally.unpricedModels],
    backendCostUsd: backendPriced ? round(tally.costUsd) : null,
    // like a Realtime session, the total is only given once it is whole; costGaps says why when it is not
    sessionCostUsd: usageComplete ? round(voiceCostUsd + tally.costUsd) : null,
    pricingComplete,
    usageComplete,
    exportComplete,
    costGaps,
  };
}
