import type {
  LiveSessionRequest,
  LiveSessionResponse,
  LiveUsageReport,
  RealtimeReaderResponse,
  RealtimeSessionResponse,
  RealtimeSessionRequest,
  RealtimeToolCallRequest,
  RealtimeToolCallResult,
  RealtimeTranscriptAck,
  RealtimeTranscriptRequest,
  RealtimeDiagnosticsRequest,
  RealtimeTurnReport,
  RealtimeUsageManifest,
} from '@nudge/shared';
import { voiceHeaders } from '../api';
import { apiUrl } from '../api-url';
import { log } from '../log';
import { authed } from '../session-expiry';

// the user id stands in for the access token
export async function createSession(user: string, conversation?: RealtimeSessionRequest): Promise<RealtimeSessionResponse> {
  const res = await authed(user, apiUrl('/api/realtime/session'), {
    method: 'POST',
    headers: voiceHeaders(user),
    body: JSON.stringify(conversation ?? {}),
  });
  if (!res.ok) throw new Error(`session ${res.status}`);
  return res.json() as Promise<RealtimeSessionResponse>;
}

// GPT-Live takes the browser's WebRTC offer and the server answers with the session's SDP answer
export async function createLiveSession(
  user: string,
  body: LiveSessionRequest,
  headers = voiceHeaders(user),
): Promise<LiveSessionResponse> {
  const res = await authed(user, apiUrl('/api/realtime/live-session'), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`live session ${res.status}`);
  return res.json() as Promise<LiveSessionResponse>;
}

export async function reportLiveUsage(user: string, body: LiveUsageReport, headers = voiceHeaders(user)): Promise<void> {
  const payload = JSON.stringify(body);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let retry = true;
    try {
      const res = await authed(user, apiUrl('/api/realtime/live-usage'), {
        method: 'POST',
        headers,
        body: payload,
        keepalive: attempt === 0,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        retry = res.status === 408 || res.status === 429 || res.status >= 500;
        throw new Error(`live usage ${res.status}`);
      }
      const ack = (await res.json()) as { ok?: boolean; traced?: boolean };
      if (ack.ok !== true) throw new Error('missing Live usage acknowledgement');
      if (ack.traced === false) {
        retry = false;
        throw new Error('Live usage was not saved to a trace');
      }
      return;
    } catch (error) {
      if (!retry || attempt === 2) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
}

export async function createReader(user: string): Promise<RealtimeReaderResponse> {
  const res = await authed(user, '/api/realtime/reader', { method: 'POST', headers: voiceHeaders(user) });
  if (!res.ok) throw new Error(`reader ${res.status}`);
  return res.json() as Promise<RealtimeReaderResponse>;
}

// closes the session server side, which writes the conversation's one row, and keepalive so it still goes out when the tab is closing
export function endSession(
  user: string,
  sessionId: string,
  reason: string,
  headers = voiceHeaders(user),
  usage?: RealtimeUsageManifest,
): void {
  if (usage) {
    void uploadUsage('/api/realtime/end', { sessionId, reason, usage }, headers, { sessionId });
    return;
  }
  void authed(user, apiUrl('/api/realtime/end'), {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId, reason }),
    keepalive: true,
  }).catch(() => undefined);
}

export function logDiagnostics(user: string, req: RealtimeDiagnosticsRequest): void {
  void authed(user, apiUrl('/api/realtime/diagnostics'), {
    method: 'POST',
    headers: voiceHeaders(user),
    body: JSON.stringify(req),
    keepalive: true,
  }).catch(() => undefined);
}

export async function reportTurn(user: string, req: RealtimeTurnReport, headers = voiceHeaders(user)): Promise<void> {
  return uploadUsage('/api/realtime/turn', req, headers, { sessionId: req.sessionId, turnId: req.turnId, exchangeId: req.exchangeId });
}

async function uploadUsage(path: string, req: object, headers: Record<string, string>, ids: Record<string, unknown>): Promise<void> {
  const body = JSON.stringify(req);
  const logger = log.scope('voice');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let status: number | null = null;
    try {
      const res = await fetch(apiUrl(path), {
        method: 'POST',
        headers,
        body,
        // keepalive has a shared 64 KiB budget; retry without it if the browser refuses the upload
        keepalive: attempt === 0 && new TextEncoder().encode(body).length < 60_000,
        signal: AbortSignal.timeout(5_000),
      });
      status = res.status;
      if (res.ok) {
        const ack = (await res.json()) as { ok?: boolean; traced?: boolean };
        if (ack.ok !== true) throw new Error('missing usage acknowledgement');
        if (ack.traced === false) logger.warn('realtime usage accepted without a LangSmith trace', ids);
        return;
      }
      if (status !== 408 && status !== 429 && status < 500) {
        logger.error('realtime usage rejected', { ...ids, status });
        return;
      }
    } catch {
      // A lost acknowledgement can mean the server already accepted this turn; retries use the same turn id.
    }
    if (attempt === 2) {
      logger.error('realtime usage upload failed after retries', { ...ids, status });
      return;
    }
    logger.warn('retrying realtime usage upload', { ...ids, attempt: attempt + 1, status });
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
}

// answers with the conversation the line was saved to, once the rep has said something
export async function logTranscript(user: string, req: RealtimeTranscriptRequest): Promise<string | null> {
  try {
    const res = await authed(user, apiUrl('/api/realtime/transcript'), {
      method: 'POST',
      headers: voiceHeaders(user),
      body: JSON.stringify(req),
    });
    if (!res.ok) return null;
    return ((await res.json()) as Partial<RealtimeTranscriptAck>).threadId ?? null;
  } catch {
    return null;
  }
}

// carries the status in its own field, so the caller can tell being signed out from the server being down
export class ToolCallFailed extends Error {
  constructor(readonly status: number) {
    super(`tool-call ${status}`);
    this.name = 'ToolCallFailed';
  }
}

export async function callTool(user: string, req: RealtimeToolCallRequest): Promise<RealtimeToolCallResult> {
  const res = await authed(user, apiUrl('/api/realtime/tool-call'), {
    method: 'POST',
    headers: voiceHeaders(user),
    body: JSON.stringify(req),
  });
  if (!res.ok) throw new ToolCallFailed(res.status);
  return res.json() as Promise<RealtimeToolCallResult>;
}
