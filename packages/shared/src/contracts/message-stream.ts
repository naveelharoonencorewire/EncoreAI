import type { MessageRequest, MessageResponse } from './api';

export const MESSAGE_SOCKET_PATH = '/api/message/socket';

export interface StreamMessageRequest {
  type: 'message';
  token: string;
  request: MessageRequest;
  devEntity?: number;
}

export type MessageStreamEvent =
  | { type: 'progress'; said: string }
  // each text replaces the draft shown so far, and the checked final answer may still correct it
  | { type: 'text'; text: string }
  | { type: 'complete'; response: MessageResponse }
  // expired marks a refused token, so the app sends the rep to sign in whatever the wording
  | { type: 'error'; message: string; expired?: true };
