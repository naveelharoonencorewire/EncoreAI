import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { GeneratedAnswer, SourceLocation } from '@nudge/shared';
import { ThreadStore } from '../conversation/thread.store';
import type { ThreadOwner } from '../conversation/thread.repository';

// the same bound as the session tracker, since a tab that closes never says so
const MAX_OPEN = 200;

interface Served {
  id: string;
  answer: GeneratedAnswer | null;
}

interface Held {
  role: 'user' | 'assistant';
  text: string;
  at: string;
  unspoken: boolean;
  served?: Served;
}

interface OpenVoiceThread {
  owner: ThreadOwner;
  continues: string | undefined;
  threadId: string | null;
  held: Held[];
  // the browser posts each line without waiting, so the writes are queued per session to keep their order and make one thread
  queue: Promise<unknown>;
  // the line the model says next is the one the browser shows a lookup's tables on, so its id is fixed when the lookup returns
  next: Served | null;
  lastId: string | null;
  // kept until there is a line in the thread to save it against
  state: string | null;
}

@Injectable()
export class VoiceThreads {
  private readonly logger = new Logger('voice-threads');
  private readonly open = new Map<string, OpenVoiceThread>();

  constructor(private readonly threads: ThreadStore) {}

  begin(sessionId: string, owner: ThreadOwner, continues?: string): void {
    this.open.set(sessionId, {
      owner,
      continues: continues || undefined,
      threadId: null,
      held: [],
      queue: Promise.resolve(),
      next: null,
      lastId: null,
      state: null,
    });
    if (this.open.size > MAX_OPEN) {
      const oldest = this.open.keys().next().value;
      if (oldest !== undefined) this.open.delete(oldest);
    }
  }

  owns(threadId: string, owner: ThreadOwner): Promise<boolean> {
    return this.threads.owns(threadId, owner);
  }

  // a session a restart forgot writes on into the conversation it had made, so its first line after it is not held back for a new one
  resume(sessionId: string, owner: ThreadOwner, threadId: string): void {
    this.begin(sessionId, owner, threadId);
    const s = this.open.get(sessionId);
    if (s) s.threadId = threadId;
  }

  line(
    sessionId: string,
    owner: ThreadOwner,
    role: 'user' | 'assistant',
    text: string,
    unspoken = false,
    at = new Date().toISOString(),
    state: string | null = null,
  ): Promise<string | null> {
    const s = this.mine(sessionId, owner);
    const said = text.trim();
    if (!s) return Promise.resolve(null);
    if (!said) return Promise.resolve(s.threadId);
    if (state) s.state = state;
    const served = role === 'assistant' ? (s.next ?? undefined) : undefined;
    if (served) s.next = null;
    const next = s.queue.then(() => this.write(sessionId, s, { role, text: said, at, unspoken, served }));
    s.queue = next.catch(() => undefined);
    return next.catch((err: unknown) => {
      this.logger.warn(`could not save a spoken line for session ${sessionId}: ${(err as Error).message}`);
      return s.threadId;
    });
  }

  // a lookup's answer goes on the line said next and its state on the thread, so the tables open and a restart keeps the conversation
  answered(sessionId: string, owner: ThreadOwner, answer: GeneratedAnswer | null, state: string | null): Promise<SourceLocation | null> {
    const s = this.mine(sessionId, owner);
    if (!s) return Promise.resolve(null);
    const next = s.next ?? { id: randomUUID(), answer: null };
    next.answer = joined(next.answer, answer);
    s.next = next;
    if (state) s.state = state;
    const saving = s.queue.then(() => this.keepState(sessionId, s));
    s.queue = saving;
    const located = (): SourceLocation | null => (s.threadId ? { threadId: s.threadId, messageId: next.id } : null);
    // only the first lookup of a conversation waits, for the line that makes its thread
    return s.threadId ? Promise.resolve(located()) : saving.then(located);
  }

  // null until the first line the rep says has made the conversation
  threadOf(sessionId: string, owner: ThreadOwner): string | null {
    return this.mine(sessionId, owner)?.threadId ?? null;
  }

  // waits for the lines still being written, so the session row can name its conversation
  async close(sessionId: string): Promise<string | null> {
    const s = this.open.get(sessionId);
    if (!s) return null;
    this.open.delete(sessionId);
    await s.queue;
    return s.threadId;
  }

  private mine(sessionId: string, owner: ThreadOwner): OpenVoiceThread | null {
    const s = this.open.get(sessionId);
    return s && s.owner.userId === owner.userId && s.owner.tenantId === owner.tenantId ? s : null;
  }

  private async write(sessionId: string, s: OpenVoiceThread, line: Held): Promise<string | null> {
    if (!s.threadId) {
      // a session where the rep never spoke leaves no conversation, and its title is the rep's first words, never a greeting
      if (line.role === 'assistant') {
        s.held.push(line);
        return null;
      }
      const thread = await this.threads.ensure(s.owner, sessionId, s.continues, line.text, 'voice');
      s.threadId = thread.id;
      for (const h of s.held.splice(0)) s.lastId = await this.threads.addVoice(thread.id, h.role, h.text, h.at, h.unspoken, h.served);
    }
    s.lastId = await this.threads.addVoice(s.threadId, line.role, line.text, line.at, line.unspoken, line.served);
    await this.keepState(sessionId, s);
    return s.threadId;
  }

  // the answer is already on screen, so a failed write costs only the context after a restart
  private async keepState(sessionId: string, s: OpenVoiceThread): Promise<void> {
    const state = s.state;
    if (!state || !s.threadId || !s.lastId) return;
    s.state = null;
    try {
      await this.threads.saveState(s.threadId, s.lastId, state);
    } catch (err) {
      this.logger.warn(`could not save the state of spoken session ${sessionId}: ${(err as Error).message}`);
    }
  }
}

// two lookups said in one breath share the line, so it keeps the tables of both
function joined(before: GeneratedAnswer | null, after: GeneratedAnswer | null): GeneratedAnswer | null {
  if (!before || !after) return after ?? before;
  return { ...after, tableSnapshots: [...(before.tableSnapshots ?? []), ...(after.tableSnapshots ?? [])] };
}
