import { Inject, Injectable } from '@nestjs/common';
import type { RealtimeSessionRequest } from '@nudge/shared';
import { VOICE_SESSION_WRITER } from './voice-session.writer';
import type { VoiceSessionWriter } from './voice-session.writer';

// a browser tab that closes never says so, so an abandoned session is evicted, or it would be kept forever
const MAX_OPEN_SESSIONS = 200;
export const ABANDONED = 'abandoned';

interface OpenSession {
  // the typed conversation the session was opened in, so a tool call answers in it whatever the browser or the model sends later
  conversation: RealtimeSessionRequest;
  tenantId: string;
  userId: string;
  voice: string | null;
  language: string | null;
  startedAt: number;
  turnCount: number;
  toolCallCount: number;
  figuresChecked: number;
  figuresUnsupported: number;
}

@Injectable()
export class VoiceSessionTracker {
  private readonly open = new Map<string, OpenSession>();

  constructor(@Inject(VOICE_SESSION_WRITER) private readonly writer: VoiceSessionWriter) {}

  start(
    sessionId: string,
    of: { tenantId: string; userId: string; voice: string | null; language: string | null; conversation?: RealtimeSessionRequest },
  ): void {
    this.open.set(sessionId, {
      ...of,
      conversation: of.conversation ?? {},
      startedAt: Date.now(),
      turnCount: 0,
      toolCallCount: 0,
      figuresChecked: 0,
      figuresUnsupported: 0,
    });
    if (this.open.size > MAX_OPEN_SESSIONS) {
      const oldest = this.open.keys().next().value;
      if (oldest !== undefined) this.end(oldest, ABANDONED);
    }
  }

  // the session id is whatever the browser sends, so a session is only moved by the rep who opened it, at the distributor it was opened at
  belongsTo(sessionId: string, scope: { userId: string; tenantId: string }): boolean {
    const s = this.open.get(sessionId);
    return s !== undefined && s.userId === scope.userId && s.tenantId === scope.tenantId;
  }

  // an id no session was opened under is let through, since a restart forgets every open session while the browser's call to the model goes on
  heldByAnother(sessionId: string, scope: { userId: string; tenantId: string }): boolean {
    return this.open.has(sessionId) && !this.belongsTo(sessionId, scope);
  }

  knows(sessionId: string): boolean {
    return this.open.has(sessionId);
  }

  conversation(sessionId: string, scope: { userId: string; tenantId: string }): RealtimeSessionRequest {
    return this.belongsTo(sessionId, scope) ? (this.open.get(sessionId)?.conversation ?? {}) : {};
  }

  toolCall(sessionId: string): void {
    const s = this.open.get(sessionId);
    if (s) s.toolCallCount += 1;
  }

  spoke(sessionId: string, checked: boolean, ok: boolean): void {
    const s = this.open.get(sessionId);
    if (!s) return;
    s.turnCount += 1;
    if (!checked) return;
    s.figuresChecked += 1;
    if (!ok) s.figuresUnsupported += 1;
  }

  end(sessionId: string, reason: string, threadId: string | null = null): void {
    const s = this.open.get(sessionId);
    if (!s) return;
    this.open.delete(sessionId);
    const endedAt = Date.now();
    this.writer.record({
      tenantId: s.tenantId,
      userId: s.userId,
      providerSessionId: sessionId,
      threadId,
      voice: s.voice,
      language: s.language,
      startedAt: new Date(s.startedAt),
      endedAt: new Date(endedAt),
      durationMs: endedAt - s.startedAt,
      turnCount: s.turnCount,
      toolCallCount: s.toolCallCount,
      figuresChecked: s.figuresChecked,
      figuresUnsupported: s.figuresUnsupported,
      endReason: reason,
    });
  }
}
