import { VOICE_MODEL_DEFAULT } from '@nudge/shared';
import type { VoiceModelChoice } from '@nudge/shared';

export type VoiceInputMode = 'hands-free' | 'push-to-talk';
export type NoiseReduction = 'near_field' | 'far_field';
export interface VoicePreferences {
  inputMode: VoiceInputMode;
  noiseReduction: NoiseReduction;
  // Realtime remains available to the offline simulator and transport tests.
  model?: VoiceModelChoice | '';
}
const KEY = 'nudge.voice-preferences';
export function voicePreferences(): VoicePreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<VoicePreferences>;
    return {
      inputMode: saved.inputMode === 'push-to-talk' ? 'push-to-talk' : 'hands-free',
      noiseReduction: saved.noiseReduction === 'far_field' ? 'far_field' : 'near_field',
      model: VOICE_MODEL_DEFAULT,
    };
  } catch {
    return { inputMode: 'hands-free', noiseReduction: 'near_field', model: VOICE_MODEL_DEFAULT };
  }
}
