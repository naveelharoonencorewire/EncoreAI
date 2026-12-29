import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { THREAD_SEARCH_MAX_LENGTH, THREAD_SEARCH_PAGE_SIZE, threadSearchTerms } from '@nudge/shared';
import type { ThreadSearchPage } from '@nudge/shared';
import { randomUUID } from 'node:crypto';
import type { GeneratedAnswer, MessageOutcome, Thread, ThreadMessage, ThreadSummary } from '@nudge/shared';
import { THREAD_REPOSITORY } from './thread.repository';
import type { ThreadChannel, ThreadOwner, ThreadRepository } from './thread.repository';
import type { SavedTurn } from './thread.repository';

@Injectable()
export class ThreadStore {
  constructor(@Inject(THREAD_REPOSITORY) private readonly repo: ThreadRepository) {}

  commitTurn(threadId: string, owner: ThreadOwner, turn: SavedTurn): Promise<void> {
    return this.repo.commitTurn(threadId, owner, turn);
  }

  saveLiveTranscript(threadId: string, messageId: string, owner: ThreadOwner, transcript: string): Promise<boolean> {
    return this.repo.saveLiveTranscript(threadId, messageId, owner, transcript);
  }

  beforeState(threadId: string, messageId: string, owner: ThreadOwner): Promise<string | null> {
    return this.repo.beforeState(threadId, messageId, owner);
  }

  locate(messageId: string, owner: ThreadOwner): Promise<{ threadId: string; superseded: boolean } | null> {
    return this.repo.locate(messageId, owner);
  }

  ensure(owner: ThreadOwner, sessionId: string, threadId: string | undefined, firstText: string, channel?: ThreadChannel): Promise<Thread> {
    return this.repo.ensure(owner, sessionId, threadId, firstText, channel);
  }

  // a spoken line has no outcome, and the line said over a lookup keeps that lookup's answer under the id the browser was given
  async addVoice(
    threadId: string,
    role: 'user' | 'assistant',
    text: string,
    at: string,
    unspoken = false,
    served?: { id: string; answer: GeneratedAnswer | null },
  ): Promise<string> {
    const message: ThreadMessage = {
      ...makeMessage(role, text, served?.answer ?? null, null, null, at),
      ...(served ? { id: served.id } : {}),
      via: 'voice',
      ...(unspoken ? { unspoken: true as const } : {}),
    };
    await this.repo.append(threadId, message);
    return message.id;
  }

  countElsewhere(owner: ThreadOwner): Promise<{ tenantId: string; conversations: number }[]> {
    return this.repo.countElsewhere(owner);
  }

  // at is passed in because the thread is not created until the answer is ready, and the rep asked before that
  addUser(threadId: string, text: string, at?: string): Promise<void> {
    return this.repo.append(threadId, makeMessage('user', text, null, null, null, at));
  }

  addAssistant(
    threadId: string,
    text: string,
    answer: GeneratedAnswer | null,
    outcome: MessageOutcome,
    dataAsOf: string | null,
  ): Promise<string> {
    const message = makeMessage('assistant', text, answer, outcome, dataAsOf);
    return this.repo.append(threadId, message).then(() => message.id);
  }

  saveState(threadId: string, messageId: string, payload: string): Promise<void> {
    return this.repo.saveState(threadId, messageId, payload);
  }

  latestState(threadId: string, owner: ThreadOwner): Promise<string | null> {
    return this.repo.latestState(threadId, owner);
  }

  owns(threadId: string, owner: ThreadOwner): Promise<boolean> {
    return this.repo.owns(threadId, owner);
  }

  listForUser(owner: ThreadOwner): Promise<ThreadSummary[]> {
    return this.repo.listForUser(owner);
  }

  async search(owner: ThreadOwner, query: string, offset = 0): Promise<ThreadSearchPage> {
    if (
      typeof query !== 'string' ||
      query.length > THREAD_SEARCH_MAX_LENGTH ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 100_000
    ) {
      throw new BadRequestException('Use a search of up to 200 characters and a valid page.');
    }
    const terms = threadSearchTerms(query);
    if (terms.length > 8) throw new BadRequestException('Use up to eight search words or quoted phrases.');
    if (!terms.length) return { results: [], nextOffset: null };
    const rows = await this.repo.search(owner, terms, offset, THREAD_SEARCH_PAGE_SIZE + 1);
    return {
      results: rows.slice(0, THREAD_SEARCH_PAGE_SIZE),
      nextOffset: rows.length > THREAD_SEARCH_PAGE_SIZE ? offset + THREAD_SEARCH_PAGE_SIZE : null,
    };
  }

  get(threadId: string, owner: ThreadOwner): Promise<Thread | null> {
    return this.repo.get(threadId, owner);
  }

  async getMessage(threadId: string, messageId: string, owner: ThreadOwner): Promise<ThreadMessage | null> {
    if (this.repo.getMessage) return this.repo.getMessage(threadId, messageId, owner);
    return (await this.repo.get(threadId, owner))?.messages.find((m) => m.id === messageId) ?? null;
  }
}

function makeMessage(
  role: 'user' | 'assistant',
  text: string,
  answer: GeneratedAnswer | null,
  outcome: MessageOutcome | null,
  dataAsOf: string | null,
  at = new Date().toISOString(),
): ThreadMessage {
  return { id: randomUUID(), role, text, answer, outcome, dataAsOf, at };
}
