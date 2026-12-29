import { questionInHouseStyle, withoutOpeningPhrase } from '@nudge/shared';
import type { WhisperBundle } from '@nudge/shared';
import { withoutChannelLabels } from '../llm/openai-llm.provider';
import { withoutRepeatedLines } from './repeats';

// the line by line rewrites of the written form, shared by the final answer and each draft, which leave the list shaping and bare-backing swap to the final
export function writtenInHouseStyle(written: string, bundle: WhisperBundle): string {
  return withoutRepeatedLines(withoutOpeningPhrase(withoutChannelLabels(questionInHouseStyle(written), bundle)));
}
