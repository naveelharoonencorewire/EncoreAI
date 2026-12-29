import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Thread, ThreadMessage, ThreadSummary, ThreadSearchResult } from '@nudge/shared';
import { searchExcerpt } from './thread-search';
import { ConflictException } from '@nestjs/common';

export interface SavedTurn {
  user: ThreadMessage;
  assistant: ThreadMessage;
  beforeState: string;
  afterState: string;
  replaceUserId?: string;
}

export function assertEditable(messages: readonly ThreadMessage[], id: string): void {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  if (!last || last.id !== id || last.via === 'voice' || messages.slice(messages.indexOf(last)).some((m) => m.via === 'voice'))
    throw new ConflictException('Only your latest typed message can be edited.');
}

export const THREAD_REPOSITORY = Symbol('THREAD_REPOSITORY');

export interface ThreadOwner {
  tenantId: string;
  userId: string;
}

export type ThreadChannel = 'text' | 'voice';

export interface ThreadRepository {
  commitTurn(threadId: string, owner: ThreadOwner, turn: SavedTurn): Promise<void>;
  saveLiveTranscript(threadId: string, messageId: string, owner: ThreadOwner, transcript: string): Promise<boolean>;
  beforeState(threadId: string, messageId: string, owner: ThreadOwner): Promise<string | null>;
  ensure(owner: ThreadOwner, sessionId: string, threadId: string | undefined, firstText: string, channel?: ThreadChannel): Promise<Thread>;
  append(threadId: string, message: ThreadMessage): Promise<void>;
  listForUser(owner: ThreadOwner): Promise<ThreadSummary[]>;
  search(owner: ThreadOwner, terms: readonly string[], offset: number, limit: number): Promise<ThreadSearchResult[]>;
  // only if this user owns it at this distributor
  get(threadId: string, owner: ThreadOwner, includeSuperseded?: boolean): Promise<Thread | null>;
  // the same user's conversations at every other distributor, counted per distributor
  countElsewhere(owner: ThreadOwner): Promise<{ tenantId: string; conversations: number }[]>;
  // the conversation state behind a thread's latest answer, one per thread, replacing the one before
  saveState(threadId: string, messageId: string, payload: string): Promise<void>;
  // only if this user owns the thread at this distributor
  latestState(threadId: string, owner: ThreadOwner): Promise<string | null>;
  // whether this user holds the thread at this distributor, without reading its messages
  owns(threadId: string, owner: ThreadOwner): Promise<boolean>;
  getMessage?(threadId: string, messageId: string, owner: ThreadOwner): Promise<ThreadMessage | null>;
  // the thread a message of this user's at this distributor is in, and whether an edit has replaced it
  locate(messageId: string, owner: ThreadOwner): Promise<{ threadId: string; superseded: boolean } | null>;
  // a store whose tables or columns are missing throws, and readiness reports it
  verify?(): Promise<void>;
}

export function titleFrom(text: string): string {
  return text.trim().slice(0, 60) || 'New thread';
}

@Injectable()
export class InMemoryThreadRepository implements ThreadRepository {
  private readonly threads = new Map<string, { tenantId: string; thread: Thread }>();
  private readonly states = new Map<string, { messageId: string; payload: string }>();
  private readonly checkpoints = new Map<string, string>();

  async beforeState(threadId: string, messageId: string, owner: ThreadOwner): Promise<string | null> {
    const thread = await this.get(threadId, owner);
    return thread?.messages.some((m) => m.id === messageId) ? (this.checkpoints.get(messageId) ?? null) : null;
  }

  async locate(messageId: string, owner: ThreadOwner): Promise<{ threadId: string; superseded: boolean } | null> {
    for (const held of this.threads.values()) {
      const message = owns(held, owner) ? held.thread.messages.find((m) => m.id === messageId) : undefined;
      if (message) return { threadId: held.thread.id, superseded: Boolean(message.supersededBy) };
    }
    return null;
  }

  async commitTurn(threadId: string, owner: ThreadOwner, turn: SavedTurn): Promise<void> {
    const held = this.threads.get(threadId);
    if (!held || !owns(held, owner)) throw new ConflictException('Conversation not found.');
    const thread = held.thread;
    const active = thread.messages.filter((m) => !m.supersededBy);
    if (turn.replaceUserId && !active.some((m) => m.id === turn.user.id)) {
      assertEditable(active, turn.replaceUserId);
      const start = active.findIndex((m) => m.id === turn.replaceUserId);
      for (const m of active.slice(start)) {
        m.supersededBy = turn.user.id;
        m.supersededAt = turn.user.at;
      }
      if (start === 0) thread.title = titleFrom(turn.user.text);
    }
    for (const message of [turn.user, turn.assistant]) {
      const at = thread.messages.findIndex((m) => m.id === message.id);
      if (at < 0) thread.messages.push(message);
      else thread.messages[at] = message;
    }
    for (const m of thread.messages) this.checkpoints.delete(m.id);
    this.checkpoints.set(turn.user.id, turn.beforeState);
    this.states.set(threadId, { messageId: turn.assistant.id, payload: turn.afterState });
  }

  async ensure(owner: ThreadOwner, sessionId: string, threadId: string | undefined, firstText: string): Promise<Thread> {
    if (threadId) {
      const existing = this.threads.get(threadId);
      if (existing && owns(existing, owner)) return existing.thread;
    }
    // always a fresh id, reusing a submitted one would let a caller overwrite another user's thread
    const thread: Thread = {
      id: randomUUID(),
      userId: owner.userId,
      sessionId,
      title: titleFrom(firstText),
      createdAt: new Date().toISOString(),
      messages: [],
    };
    this.threads.set(thread.id, { tenantId: owner.tenantId, thread });
    return thread;
  }

  async append(threadId: string, message: ThreadMessage): Promise<void> {
    this.threads.get(threadId)?.thread.messages.push(message);
  }

  async saveLiveTranscript(threadId: string, messageId: string, owner: ThreadOwner, transcript: string): Promise<boolean> {
    const held = this.threads.get(threadId);
    const message = held && owns(held, owner) ? held.thread.messages.find((m) => m.id === messageId && !m.supersededBy) : undefined;
    if (message?.role !== 'assistant' || message.via !== 'voice' || message.answer?.liveTranscript === undefined) return false;
    if (transcript.length > message.answer.liveTranscript.length) message.answer = { ...message.answer, liveTranscript: transcript };
    return true;
  }

  async listForUser(owner: ThreadOwner): Promise<ThreadSummary[]> {
    return [...this.threads.values()]
      .filter((t) => owns(t, owner))
      .map((t) => t.thread)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((t) => ({
        id: t.id,
        title: t.title,
        createdAt: t.createdAt,
        messageCount: t.messages.filter((m) => !m.supersededBy).length,
      }));
  }

  async get(threadId: string, owner: ThreadOwner, includeSuperseded = false): Promise<Thread | null> {
    const t = this.threads.get(threadId);
    return t && owns(t, owner) ? { ...t.thread, messages: t.thread.messages.filter((m) => includeSuperseded || !m.supersededBy) } : null;
  }

  async owns(threadId: string, owner: ThreadOwner): Promise<boolean> {
    const t = this.threads.get(threadId);
    return t !== undefined && owns(t, owner);
  }

  async search(owner: ThreadOwner, terms: readonly string[], offset: number, limit: number): Promise<ThreadSearchResult[]> {
    if (!terms.length) return [];
    return [...this.threads.values()]
      .filter((t) => owns(t, owner))
      .map((t) => t.thread)
      .map((t) => ({ ...t, messages: t.messages.filter((m) => !m.supersededBy) }))
      .filter((t) => terms.every((term) => [t.title, ...t.messages.map((m) => m.text)].some((text) => text.toLowerCase().includes(term))))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      .slice(offset, offset + limit)
      .map((t) => ({
        id: t.id,
        title: t.title,
        createdAt: t.createdAt,
        messageCount: t.messages.length,
        excerpt: searchExcerpt(t.messages.find((m) => terms.some((term) => m.text.toLowerCase().includes(term)))?.text ?? t.title, terms),
      }));
  }

  async saveState(threadId: string, messageId: string, payload: string): Promise<void> {
    if (this.threads.has(threadId)) this.states.set(threadId, { messageId, payload });
  }

  async latestState(threadId: string, owner: ThreadOwner): Promise<string | null> {
    const t = this.threads.get(threadId);
    return t && owns(t, owner) ? (this.states.get(threadId)?.payload ?? null) : null;
  }

  async countElsewhere(owner: ThreadOwner): Promise<{ tenantId: string; conversations: number }[]> {
    const counts = new Map<string, number>();
    for (const t of this.threads.values()) {
      if (t.thread.userId !== owner.userId || t.tenantId === owner.tenantId) continue;
      counts.set(t.tenantId, (counts.get(t.tenantId) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([tenantId, conversations]) => ({ tenantId, conversations }));
  }
}

function owns(held: { tenantId: string; thread: Thread }, owner: ThreadOwner): boolean {
  return held.thread.userId === owner.userId && held.tenantId === owner.tenantId;
}
