import { describe, it, expect } from 'vitest';
import { setting } from '../src/common/setting';

describe('a setting read from the environment', () => {
  it('uses the fallback when the variable is unset', () => {
    expect(setting('NUDGE_FAST_MODEL', 'gpt-5.4-mini', {})).toBe('gpt-5.4-mini');
  });

  it('uses the fallback when the variable is blank, as a copied .env.example or a compose ${VAR:-} leaves it', () => {
    expect(setting('NUDGE_TRANSCRIPT_LOG', './logs/transcript.jsonl', { NUDGE_TRANSCRIPT_LOG: '' })).toBe('./logs/transcript.jsonl');
    expect(setting('NUDGE_TRANSCRIBE_MODEL', 'gpt-transcribe', { NUDGE_TRANSCRIBE_MODEL: '   ' })).toBe('gpt-transcribe');
  });

  it('uses the value when one is set, trimmed', () => {
    expect(setting('NUDGE_REALTIME_VOICE', 'echo', { NUDGE_REALTIME_VOICE: ' ash ' })).toBe('ash');
  });
});
