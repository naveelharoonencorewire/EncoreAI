import { MESSAGE_SOCKET_PATH } from '@nudge/shared';
import type { MessageResponse, MessageStreamEvent, StreamMessageRequest } from '@nudge/shared';
import { socketUrl } from './api-url';
import { sessionRefused } from './session-expiry';

export interface StreamCallbacks {
  onProgress: (said: string) => void;
  onText: (text: string) => void;
}

// the question never reached the server, so asking it again another way cannot ask it twice
export class SocketUnavailable extends Error {
  constructor() {
    super('Could not connect to Nudge. Please try again.');
    this.name = 'SocketUnavailable';
  }
}

export function streamMessage(body: StreamMessageRequest, callbacks: StreamCallbacks, signal: AbortSignal): Promise<MessageResponse> {
  return new Promise((resolve, reject) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(socketUrl(MESSAGE_SOCKET_PATH));
    } catch {
      // a content security policy that does not count wss as its own origin throws here, before the socket can fail later
      reject(new SocketUnavailable());
      return;
    }
    let settled = false;
    let sent = false;
    const finish = (response?: MessageResponse, error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      socket.close();
      if (response) resolve(response);
      else reject(error);
    };
    const abort = (): void => finish(undefined, new DOMException('Question cancelled', 'AbortError'));
    const timeout = window.setTimeout(() => finish(undefined, new Error('The connection timed out. Please try again.')), 5 * 60_000);
    socket.onopen = () => {
      socket.send(JSON.stringify(body));
      sent = true;
    };
    socket.onmessage = (event) => {
      if (settled) return;
      try {
        const data = JSON.parse(String(event.data)) as MessageStreamEvent;
        if (data.type === 'progress') callbacks.onProgress(data.said);
        else if (data.type === 'text') callbacks.onText(data.text);
        else if (data.type === 'complete') finish(data.response);
        else if (data.type === 'error') {
          if (data.expired) sessionRefused(body.token);
          finish(undefined, new Error(data.message));
        }
      } catch {
        finish(undefined, new Error('The answer stream could not be read. Please try again.'));
      }
    };
    socket.onerror = () => finish(undefined, sent ? new Error('Could not connect to Nudge. Please try again.') : new SocketUnavailable());
    socket.onclose = () =>
      finish(undefined, sent ? new Error('Connection lost before the answer finished. Please try again.') : new SocketUnavailable());
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// a draft is shown a word at a time even when it lands in one burst, unless the rep has asked for less motion
export function revealText(write: (text: string) => void, signal: AbortSignal) {
  let shown = '';
  let target = '';
  let frame = 0;
  let last = 0;
  let credit = 0;
  const wordMs = 28;
  const tick = (now: number): void => {
    if (signal.aborted) return;
    credit += Math.min(now - (last || now - wordMs), 64);
    last = now;
    let words = Math.floor(credit / wordMs);
    credit -= words * wordMs;
    let end = shown.length;
    while (words-- > 0 && end < target.length) {
      const word = /^\s*\S+\s*/.exec(target.slice(end));
      end += word ? word[0].length : target.length - end;
    }
    if (end !== shown.length) {
      shown = target.slice(0, end);
      write(shown);
    }
    if (shown !== target) frame = requestAnimationFrame(tick);
    else {
      frame = 0;
      last = 0;
      credit = 0;
    }
  };
  const push = (text: string): void => {
    if (signal.aborted) return;
    if (!text.startsWith(shown)) shown = '';
    target = text;
    if (reducedMotion()) {
      shown = target;
      write(shown);
      return;
    }
    if (!frame && shown !== target) frame = requestAnimationFrame(tick);
  };
  const cancel = (): void => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  signal.addEventListener('abort', cancel, { once: true });
  return {
    push,
    dispose: (): void => {
      cancel();
      signal.removeEventListener('abort', cancel);
    },
  };
}
