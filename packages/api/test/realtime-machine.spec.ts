import { describe, it, expect } from 'vitest';
import { canBargeIn, initialRealtimeState, isSessionLive, realtimeReducer } from '@nudge/shared';
import type { RealtimeEvent, RealtimeState } from '@nudge/shared';

function run(events: RealtimeEvent[], from: RealtimeState = initialRealtimeState): RealtimeState {
  return events.reduce((s, e) => realtimeReducer(s, e), from);
}

describe('realtime session machine', () => {
  it('walks the happy path to a live listening session', () => {
    const s = run([{ type: 'START' }, { type: 'PERMISSION_GRANTED' }, { type: 'CONNECTED' }]);
    expect(s).toBe('listening');
    expect(isSessionLive(s)).toBe(true);
  });

  it('runs a tool call and then speaks the result', () => {
    const s = run([
      { type: 'START' },
      { type: 'PERMISSION_GRANTED' },
      { type: 'CONNECTED' },
      { type: 'TOOL_CALL' },
      { type: 'TOOL_RESULT' },
    ]);
    expect(s).toBe('model_speaking');
    expect(canBargeIn(s)).toBe(true);
  });

  it('lets the user barge in while the model is speaking', () => {
    expect(realtimeReducer('model_speaking', { type: 'USER_SPEECH' })).toBe('listening');
  });

  it('blocks on denied permission, then can fall back to text', () => {
    const blocked = run([{ type: 'START' }, { type: 'PERMISSION_DENIED' }]);
    expect(blocked).toBe('permission_blocked');
    expect(realtimeReducer(blocked, { type: 'FALLBACK_TEXT' })).toBe('degraded_text');
  });

  it('asks for the microphone again when the rep retries after a refusal, and goes live once it is granted', () => {
    // the controller connects on a retry whatever the machine says, so a machine that stays blocked shows "Microphone blocked" over a live session
    const s = run([{ type: 'START' }, { type: 'PERMISSION_GRANTED' }, { type: 'CONNECTED' }], 'permission_blocked');
    expect(s).toBe('listening');
    expect(realtimeReducer('permission_blocked', { type: 'START' })).toBe('requesting_permission');
  });

  it('can stop from any live state back to idle', () => {
    expect(realtimeReducer('model_speaking', { type: 'STOP' })).toBe('idle');
    expect(realtimeReducer('tool_running', { type: 'STOP' })).toBe('idle');
  });

  it('surfaces errors from anywhere and can reconnect', () => {
    const errored = realtimeReducer('listening', { type: 'ERROR', message: 'drop' });
    expect(errored).toBe('error');
    expect(realtimeReducer(errored, { type: 'RECONNECT' })).toBe('connecting');
  });

  it('reconnects from any live state when the connection drops, and from nowhere else', () => {
    for (const live of ['listening', 'model_speaking', 'tool_running', 'waiting_clarify'] as const) {
      expect(realtimeReducer(live, { type: 'RECONNECT' })).toBe('connecting');
    }
    expect(realtimeReducer('idle', { type: 'RECONNECT' })).toBe('idle');
    expect(realtimeReducer('degraded_text', { type: 'RECONNECT' })).toBe('degraded_text');
  });
});
