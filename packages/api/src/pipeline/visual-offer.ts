import { VISUAL_OFFER } from '@nudge/shared';
import type { ConversationState } from '@nudge/shared';
import type { PipelineResult } from './pipeline-result';

export function offerVisual(result: PipelineResult, state: ConversationState, spoken: string): string {
  const chart = result.answer?.availableChart;
  if (
    !chart ||
    result.outcome !== 'answered' ||
    !state.pendingChart ||
    state.pendingClarification ||
    state.pendingFollowUp?.length ||
    /\?\s*$/.test(spoken)
  )
    return spoken;

  const offer = JSON.stringify([result.resolvedCustId, chart.title]);
  if (state.offeredVisuals?.includes(offer)) return spoken;
  state.pendingVisualOffer = true;
  state.offeredVisuals = [...(state.offeredVisuals ?? []), offer];
  return `${spoken} ${VISUAL_OFFER}`;
}
