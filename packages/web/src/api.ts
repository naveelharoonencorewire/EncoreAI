import { DEV_ENTITY_HEADER } from '@nudge/shared';
import type {
  AccountSearchResponse,
  MessageRequest,
  MessageProgress,
  SourceLocation,
  SourceTablePage,
  AccountMention,
  AccountSuggestion,
  AnswerFeedbackRequest,
  DevEntityList,
  MessageResponse,
  Suggestions,
  Thread,
  ThreadsElsewhere,
  ThreadSummary,
  VoiceLabConfig,
  VoiceLabSessionRequest,
  VoiceLabSessionResponse,
} from '@nudge/shared';

import { SocketUnavailable, streamMessage } from './message-stream';
import type { ThreadSearchPage } from '@nudge/shared';
import type { StreamCallbacks } from './message-stream';
import { apiUrl } from './api-url';
import { SESSION_EXPIRED, authed } from './session-expiry';

// the dataset the browser is looking at, a development aid, and the server decides whether it means anything
let devEntity: number | null = null;

// a network or proxy that will not carry a websocket still gets its answer, only without the progress and the draft
export async function sendStreamMessage(
  token: string,
  sessionId: string,
  threadId: string | undefined,
  text: string,
  requestId: string,
  callbacks: StreamCallbacks,
  signal: AbortSignal,
  accountMentions?: AccountMention[],
  editMessageId?: string,
  direct?: MessageRequest['direct'],
  accountInView?: number,
): Promise<MessageResponse> {
  try {
    return await streamMessage(
      {
        type: 'message',
        token,
        request: {
          sessionId,
          threadId,
          text,
          requestId,
          editMessageId,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(accountMentions?.length ? { accountMentions } : {}),
          ...(accountInView !== undefined ? { accountInView } : {}),
          ...(direct ? { direct } : {}),
        },
        ...(devEntity !== null ? { devEntity } : {}),
      },
      callbacks,
      signal,
    );
  } catch (e) {
    if (!(e instanceof SocketUnavailable) || signal.aborted) throw e;
    callbacks.onProgress('Looking into it');
    return sendMessage(
      token,
      sessionId,
      threadId,
      text,
      requestId,
      signal,
      accountMentions,
      editMessageId,
      undefined,
      undefined,
      direct,
      accountInView,
    );
  }
}

export function setDevEntity(entityId: number | null): void {
  devEntity = entityId;
}

export function accountSearchContext(): number | null {
  return devEntity;
}

function headers(token: string, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { authorization: token, ...extra };
  if (devEntity !== null) h[DEV_ENTITY_HEADER] = String(devEntity);
  return h;
}

// the voice path posts its own requests, and they need the same entity or a spoken answer comes from the other dataset
export function voiceHeaders(token: string): Record<string, string> {
  return headers(token, { 'content-type': 'application/json' });
}

export async function sendMessage(
  token: string,
  sessionId: string,
  threadId: string | undefined,
  text: string,
  requestId?: string,
  signal?: AbortSignal,
  accountMentions?: AccountMention[],
  editMessageId?: string,
  // only GPT-Live sets this, for words it heard rather than typed, so a misheard account name is matched as heard
  spoken?: boolean,
  liveSessionId?: string,
  direct?: MessageRequest['direct'],
  accountInView?: number,
): Promise<MessageResponse> {
  const res = await authed(token, apiUrl('/api/message'), {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({
      sessionId,
      threadId,
      text,
      requestId,
      editMessageId,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(accountMentions?.length ? { accountMentions } : {}),
      ...(spoken ? { spoken: true } : {}),
      ...(liveSessionId ? { liveSessionId } : {}),
      ...(direct ? { direct } : {}),
      ...(accountInView !== undefined ? { accountInView } : {}),
    }),
    signal,
  });
  if (!res.ok) throw new Error(res.status === 401 ? SESSION_EXPIRED : `API ${res.status}`);
  return res.json() as Promise<MessageResponse>;
}

export async function getMessageProgress(token: string, requestId: string, signal: AbortSignal): Promise<MessageProgress | null> {
  const res = await authed(token, apiUrl(`/api/message/progress/${encodeURIComponent(requestId)}`), { headers: headers(token), signal });
  return res.ok ? ((await res.json()) as MessageProgress) : null;
}

// what GPT-Live actually said for an answer, kept beside the full report so a reopened chat shows the same words
export async function saveLiveTranscript(token: string, threadId: string, messageId: string, transcript: string): Promise<void> {
  const res = await authed(
    token,
    apiUrl(`/api/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}/live-transcript`),
    {
      method: 'POST',
      headers: headers(token, { 'content-type': 'application/json' }),
      body: JSON.stringify({ transcript }),
    },
  );
  if (!res.ok) throw new Error(`API ${res.status}`);
}

// @ suggestions in the question box; the Accounts panel uses searchAccounts below
export async function suggestAccounts(token: string, query: string, signal: AbortSignal): Promise<AccountSuggestion[]> {
  const res = await authed(token, apiUrl(`/api/accounts/suggest?q=${encodeURIComponent(query)}`), {
    headers: headers(token),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (!res.ok) throw new Error('Account suggestions unavailable');
  return ((await res.json()) as { accounts: AccountSuggestion[] }).accounts;
}

// the panel shows this beside its Try again button, so a failed load never reads as a rep with no conversations
const THREADS_UNAVAILABLE = 'Could not load your conversations.';

export async function listThreads(token: string): Promise<ThreadSummary[]> {
  const res = await authed(token, apiUrl('/api/threads'), { headers: headers(token), signal: AbortSignal.timeout(15_000) }).catch(() => {
    throw new Error(THREADS_UNAVAILABLE);
  });
  if (res.status === 401 || res.status === 403) throw new Error('Your session has expired. Sign in again.');
  if (!res.ok) throw new Error(THREADS_UNAVAILABLE);
  return res.json() as Promise<ThreadSummary[]>;
}

export async function listThreadsElsewhere(token: string): Promise<ThreadsElsewhere[]> {
  const res = await authed(token, apiUrl('/api/threads/elsewhere'), { headers: headers(token) });
  if (!res.ok) return [];
  return res.json() as Promise<ThreadsElsewhere[]>;
}

export async function searchThreads(token: string, query: string, offset = 0, signal?: AbortSignal): Promise<ThreadSearchPage> {
  const params = new URLSearchParams({ q: query, offset: String(offset) });
  const res = await authed(token, apiUrl(`/api/threads/search?${params}`), {
    headers: headers(token),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(res.status === 400 ? body.message || 'Check your search words.' : 'Conversation search is unavailable. Try again.');
  }
  return res.json() as Promise<ThreadSearchPage>;
}

export async function listAccounts(token: string): Promise<string[]> {
  const res = await authed(token, apiUrl('/api/accounts'), { headers: headers(token) });
  if (!res.ok) return [];
  const body = (await res.json()) as { accounts?: string[] };
  return body.accounts ?? [];
}

export async function getSuggestions(token: string): Promise<Suggestions | null> {
  const res = await authed(token, apiUrl('/api/suggestions'), { headers: headers(token) });
  if (!res.ok) return null;
  return res.json() as Promise<Suggestions>;
}

export async function searchAccounts(token: string, query: string, offset: number, signal: AbortSignal): Promise<AccountSearchResponse> {
  const params = new URLSearchParams({ q: query, offset: String(offset) });
  const res = await authed(token, apiUrl(`/api/accounts/search?${params}`), { headers: headers(token), signal });
  if (!res.ok)
    throw new Error(res.status === 401 ? 'Your session has expired. Sign in again.' : 'Could not load your customers. Please try again.');
  return res.json() as Promise<AccountSearchResponse>;
}

export async function getSourceTable(
  token: string,
  location: SourceLocation,
  sourceId: string,
  params: { offset: number; filter: string; sort?: string; direction: string },
  signal: AbortSignal,
): Promise<SourceTablePage> {
  const query = new URLSearchParams({ offset: String(params.offset), filter: params.filter, direction: params.direction });
  if (params.sort) query.set('sort', params.sort);
  const path = `/api/threads/${encodeURIComponent(location.threadId)}/messages/${encodeURIComponent(location.messageId)}/sources/${encodeURIComponent(sourceId)}?${query}`;
  const res = await authed(token, apiUrl(path), { headers: headers(token), signal });
  if (!res.ok)
    throw new Error(
      res.status === 404 || res.status === 403
        ? 'This source is no longer available with your current access.'
        : 'Could not load this source. Please try again.',
    );
  return res.json() as Promise<SourceTablePage>;
}

// off is the normal answer, since only a test deployment turns the voice tests page on
export async function getVoiceLab(token: string): Promise<VoiceLabConfig | null> {
  try {
    const res = await authed(token, apiUrl('/api/voice-lab'), { headers: headers(token) });
    if (!res.ok) return null;
    const config = (await res.json()) as VoiceLabConfig;
    return config.enabled ? config : null;
  } catch {
    return null;
  }
}

export async function startVoiceLab(token: string, body: VoiceLabSessionRequest): Promise<VoiceLabSessionResponse> {
  const res = await authed(token, apiUrl('/api/voice-lab/session'), {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const said = (await res.json().catch(() => null)) as { message?: unknown } | null;
    throw new Error(typeof said?.message === 'string' ? said.message : 'The voice test could not be started. Try again in a moment.');
  }
  return res.json() as Promise<VoiceLabSessionResponse>;
}

// an empty list is the normal answer because the switch is off in any real deployment
export async function listEntities(): Promise<DevEntityList> {
  const res = await fetch(apiUrl('/api/entities'));
  if (!res.ok) return { entities: [], current: 0, enabled: false };
  return res.json() as Promise<DevEntityList>;
}

export async function sendFeedback(token: string, body: AnswerFeedbackRequest): Promise<boolean> {
  const res = await authed(token, apiUrl('/api/feedback'), {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify(body),
  });
  return res.ok;
}

// null only for a conversation the server does not have, and any other refusal throws so a fault is never taken for one that is gone
export async function getThread(token: string, threadId: string): Promise<Thread | null> {
  const res = await authed(token, apiUrl(`/api/threads/${encodeURIComponent(threadId)}`), {
    headers: headers(token),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw Object.assign(new Error(`The conversation could not be loaded (${res.status}).`), { status: res.status });
  return res.json() as Promise<Thread>;
}

export async function stopMessage(token: string, request: MessageRequest, shownText: string): Promise<MessageResponse> {
  const res = await authed(token, apiUrl('/api/message/stop'), {
    method: 'POST',
    headers: headers(token, { 'content-type': 'application/json' }),
    body: JSON.stringify({ ...request, shownText }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok)
    throw Object.assign(new Error('The stopped answer could not be saved. Try stopping again before sending another message.'), {
      status: res.status,
    });
  return res.json() as Promise<MessageResponse>;
}
