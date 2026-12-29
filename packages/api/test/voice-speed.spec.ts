import { describe, it, expect } from 'vitest';
import { voiceSpeed, VOICE_SPEED_DEFAULT, VOICE_SPEED_MAX, VOICE_SPEED_MIN } from '@nudge/shared';
import { FakeRealtimeBroker } from '../src/realtime/realtime.broker';
import type { PermissionScope } from '@nudge/shared';

// with no rate on the session every answer is read slowly enough to sound like hesitation

const SCOPE = {
  tenantId: '1001',
  userId: 'u-speed',
  displayName: 'Speed',
  roles: [],
  custIds: [1],
  allowedCategories: [],
} as unknown as PermissionScope;

describe('how fast the words come out', () => {
  it('puts a rate on the session rather than leaving the API default', async () => {
    const session = await new FakeRealtimeBroker().createSession(SCOPE);
    expect(session.config.speed).toBe(VOICE_SPEED_DEFAULT);
  });

  it('reads a setting and falls back when there is nothing readable to read', () => {
    expect(voiceSpeed('1.3')).toBe(1.3);
    for (const raw of [undefined, '', '  ', 'fast']) expect(voiceSpeed(raw)).toBe(VOICE_SPEED_DEFAULT);
  });

  // the session endpoint refuses anything outside the range, so a bad setting would take the whole voice path down, worse than sounding wrong
  it('clamps rather than letting a bad setting fail the session mint', () => {
    expect(voiceSpeed('3')).toBe(VOICE_SPEED_MAX);
    expect(voiceSpeed('0.01')).toBe(VOICE_SPEED_MIN);
    expect(voiceSpeed('-2')).toBe(VOICE_SPEED_MIN);
  });
});
