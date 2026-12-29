import type { RealtimeEvent, RealtimeState } from '../contracts/realtime';

export const initialRealtimeState: RealtimeState = 'idle';

const LIVE: readonly RealtimeState[] = ['listening', 'model_speaking', 'tool_running', 'waiting_clarify'];

export function isSessionLive(state: RealtimeState): boolean {
  return LIVE.includes(state);
}

export function canBargeIn(state: RealtimeState): boolean {
  return state === 'model_speaking';
}

export function realtimeReducer(state: RealtimeState, event: RealtimeEvent): RealtimeState {
  switch (event.type) {
    case 'STOP':
      return 'idle';
    case 'ERROR':
      return 'error';
    case 'FALLBACK_TEXT':
      return 'degraded_text';
    // a live session whose connection dropped is connected again, which the error state could already ask for
    case 'RECONNECT':
      return isSessionLive(state) || state === 'error' || state === 'connecting' ? 'connecting' : state;
    default:
      break;
  }

  switch (state) {
    case 'idle':
      return event.type === 'START' ? 'requesting_permission' : state;

    case 'requesting_permission':
      if (event.type === 'PERMISSION_GRANTED') return 'connecting';
      if (event.type === 'PERMISSION_DENIED') return 'permission_blocked';
      return state;

    case 'connecting':
      if (event.type === 'CONNECTED') return 'listening';
      return state;

    case 'listening':
      if (event.type === 'MODEL_SPEAKING') return 'model_speaking';
      if (event.type === 'TOOL_CALL') return 'tool_running';
      if (event.type === 'CLARIFY') return 'waiting_clarify';
      return state;

    case 'model_speaking':
      if (event.type === 'USER_SPEECH') return 'listening';
      if (event.type === 'MODEL_DONE') return 'listening';
      if (event.type === 'TOOL_CALL') return 'tool_running';
      if (event.type === 'CLARIFY') return 'waiting_clarify';
      return state;

    case 'tool_running':
      if (event.type === 'TOOL_RESULT') return 'model_speaking';
      if (event.type === 'MODEL_SPEAKING') return 'model_speaking';
      if (event.type === 'CLARIFY') return 'waiting_clarify';
      return state;

    case 'waiting_clarify':
      if (event.type === 'USER_SPEECH') return 'listening';
      if (event.type === 'MODEL_SPEAKING') return 'model_speaking';
      if (event.type === 'TOOL_CALL') return 'tool_running';
      return state;

    case 'permission_blocked':
      // a retry asks for the microphone again, since the controller connects on START whatever this says and would go live under a blocked label
      return event.type === 'START' ? 'requesting_permission' : state;

    case 'degraded_text':
      return event.type === 'START' ? 'requesting_permission' : state;

    case 'error':
      if (event.type === 'START') return 'requesting_permission';
      return state;

    default:
      return state;
  }
}
