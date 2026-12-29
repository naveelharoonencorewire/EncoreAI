import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { MessageRequest } from '@nudge/shared';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { ConversationStateStore } from '../src/conversation/state.store';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { ProgressBoard } from '../src/common/progress';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';
import { stateFromSaved } from '../src/conversation/saved-state';
import { reportDraft, withAnswerStream, withCheckedDraft } from '../src/common/answer-stream';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { recordLlmCall } from '../src/common/llm-call-log';
import { turnSpans } from '../src/common/turn-spans';
import { MAX_TURNS_PER_REP, TypedTurns } from '../src/conversation/typed-turns';

const scope = scopeFromToken('dana');
const owner = { tenantId: scope.tenantId, userId: scope.userId };
const ask = (text: string, threadId?: string, editMessageId?: string): MessageRequest => ({
  sessionId: 'typed-edits',
  requestId: randomUUID(),
  text,
  threadId,
  editMessageId,
  timeZone: 'America/Chicago',
});

// a draft reaches the turn only where a socket is listening, as in the browser
const overSocket = <T>(run: () => Promise<T>): Promise<T> => withAnswerStream(() => undefined, run);
// the answer's first sentence or line, where a stop keeps all of what was shown
const lead = (text: string): string => /^[^\n]*?(?:[.!?](?=\s)|(?=\n))/.exec(text)?.[0] ?? text;
const streamed = (draft: string): Promise<void> =>
  withCheckedDraft(
    () => true,
    async () => reportDraft(draft),
  );

function process(repo: ThreadRepository, llm?: FakeLlmProvider) {
  const states = new ConversationStateStore();
  const pipeline = buildPipeline({ state: states, llm });
  const transcript = { append: vi.fn() };
  const telemetry = { record: vi.fn() };
  const threads = new ThreadStore(repo);
  const controller = new ConversationController(
    pipeline,
    threads,
    telemetry as unknown as TelemetryService,
    transcript as unknown as TranscriptLog,
    new MockDataProvider(),
    new EntityContext(0),
    new ProgressBoard(),
    states,
  );
  return { states, pipeline, controller, threads, transcript, telemetry };
}

// a note that waits to be let go, as a slow model call would
class SlowNote extends FakeLlmProvider {
  release: (() => void) | null = null;
  async memoryNote(): Promise<string> {
    await new Promise<void>((r) => (this.release = r));
    return 'They are working on Williams Collective.';
  }
}

const repositories: [string, () => ThreadRepository][] = [
  ['memory', () => new InMemoryThreadRepository()],
  ['SQLite', () => new SqliteThreadRepository(':memory:')],
];

describe.each(repositories)('typed Stop/Edit (%s)', (_, make) => {
  it('replaces only the latest turn, retains originals for audit, and updates first-turn title/search', async () => {
    const repo = make();
    const p = process(repo);
    const first = await p.controller.message(scope, 'first', ask('Show monthly sales for Williams Collective'));
    const spy = vi.spyOn(p.pipeline, 'run');
    const replacement = await p.controller.message(scope, 'edit', ask('Hello', first.threadId, first.userMessageId));
    expect(spy).toHaveBeenCalledTimes(1);
    const active = await repo.get(first.threadId, owner);
    expect(active?.messages.map((m) => m.id)).toEqual([replacement.userMessageId, replacement.messageId]);
    expect(active?.title).toBe('Hello');
    expect((await repo.get(first.threadId, owner, true))?.messages).toHaveLength(4);
    const originals = (await repo.get(first.threadId, owner, true))!.messages.slice(0, 2);
    expect(originals.every((m) => m.supersededBy === replacement.userMessageId && m.supersededAt)).toBe(true);
    expect(await repo.search(owner, ['williams'], 0, 20)).toEqual([]);
    expect((await repo.listForUser(owner))[0].messageCount).toBe(2);
    expect(await p.threads.getMessage(first.threadId, first.messageId!, owner)).toBeNull();
    expect(p.transcript.append.mock.calls.at(-1)?.[0]).toMatchObject({ replacesMessageId: first.userMessageId });
    expect((await p.controller.thread(scope, first.threadId)).editableMessageId).toBe(replacement.userMessageId);
  });

  it('keeps one edit checkpoint per thread, on its latest typed question', async () => {
    const repo = make();
    const p = process(repo);
    const first = await p.controller.message(scope, 'one', ask('Hello'));
    const second = await p.controller.message(scope, 'two', ask('Show monthly sales for Williams Collective', first.threadId));
    const third = await p.controller.message(scope, 'three', ask('What should I talk to Hollis Partners about?', first.threadId));
    expect(await repo.beforeState(first.threadId, first.userMessageId!, owner)).toBeNull();
    expect(await repo.beforeState(first.threadId, second.userMessageId!, owner)).toBeNull();
    expect(await repo.beforeState(first.threadId, third.userMessageId!, owner)).toBeTruthy();
    const edited = await p.controller.message(scope, 'edit', ask('Hello again', first.threadId, third.userMessageId));
    expect(await repo.beforeState(first.threadId, edited.userMessageId!, owner)).toBeTruthy();
    expect(await repo.beforeState(first.threadId, second.userMessageId!, owner)).toBeNull();
  });

  it('rolls back full memory across restart, including charts, notes and pending actions', async () => {
    const repo = make();
    const p = process(repo);
    const first = await p.controller.message(scope, 'first', ask('Show monthly sales for Williams Collective'));
    expect(p.states.peek('typed-edits', scope)?.pendingChart).toBeTruthy();
    const restarted = process(repo);
    const edited = await restarted.controller.message(scope, 'edit', ask('Hello', first.threadId, first.userMessageId));
    const state = restarted.states.peek('typed-edits', scope)!;
    expect(state.activeCustomer).toBeNull();
    expect(state.pendingChart).toBeFalsy();
    expect(state.turnNotes?.some((n) => /monthly sales/i.test(n.asked))).toBeFalsy();
    const chart = await restarted.controller.message(scope, 'chart', ask('chart that', first.threadId));
    expect(chart.answer?.chart).toBeUndefined();
    const saved = await repo.latestState(edited.threadId, owner);
    expect(stateFromSaved(saved!, 'typed-edits', scope)?.pendingChart).toBeFalsy();
  });

  it('restores the entire pre-edit checkpoint before interpreting a pronoun-only edited message', async () => {
    const repo = make();
    const p = process(repo);
    const first = await p.controller.message(scope, 'first', ask('Show monthly sales for Williams Collective'));
    const second = await p.controller.message(scope, 'second', ask('What should I talk to Hollis Partners about?', first.threadId));
    const checkpoint = await repo.beforeState(first.threadId, second.userMessageId!, owner);
    const expected = stateFromSaved(checkpoint!, 'typed-edits', scope)!;
    expect(expected.pendingChart).toBeTruthy();
    const run = p.pipeline.run.bind(p.pipeline);
    vi.spyOn(p.pipeline, 'run').mockImplementationOnce(async (...args) => {
      expect(p.states.getOrCreate(args[0], args[1])).toEqual(expected);
      return run(...args);
    });
    await p.controller.message(scope, 'edit', ask('and their returns?', first.threadId, second.userMessageId));
    expect(p.states.peek('typed-edits', scope)?.activeCustomer?.name).toBe('Williams Collective');
    expect(
      p.states.peek('typed-edits', scope)?.turnNotes?.some((n) => n.asked === 'What should I talk to Hollis Partners about?'),
    ).toBeFalsy();
  });

  it('keeps earlier turns intact and can edit the replacement again', async () => {
    const repo = make();
    const p = process(repo);
    const first = await p.controller.message(scope, 'one', ask('Hello'));
    const second = await p.controller.message(scope, 'two', ask('Show monthly sales for Williams Collective', first.threadId));
    const run = vi.spyOn(p.pipeline, 'run');
    const edit = await p.controller.message(
      scope,
      'edit',
      ask('What should I talk to Williams Collective about?', first.threadId, second.userMessageId),
    );
    await p.controller.message(scope, 'edit-again', ask('Hello again', first.threadId, edit.userMessageId));
    expect(run).toHaveBeenCalledTimes(2);
    const active = (await repo.get(first.threadId, owner))!;
    expect(active.title).toBe('Hello');
    expect(active.messages.slice(0, 2).map((m) => m.id)).toEqual([first.userMessageId, first.messageId]);
    expect(active.messages).toHaveLength(4);
    expect((await repo.get(first.threadId, owner, true))?.messages).toHaveLength(8);
    await expect(p.controller.message(scope, 'old-edit', ask('No', first.threadId, first.userMessageId))).rejects.toThrow(/latest/);
  });

  it('rejects voice turns, missing checkpoints and another owner', async () => {
    const repo = make();
    const p = process(repo);
    const first = await p.controller.message(scope, 'one', ask('Hello'));
    await p.threads.addVoice(first.threadId, 'user', 'Spoken question', new Date().toISOString());
    const last = (await repo.get(first.threadId, owner))!.messages.at(-1)!;
    await expect(p.controller.message(scope, 'voice-edit', ask('Changed', first.threadId, last.id))).rejects.toThrow(/typed/);
    const legacy = await repo.ensure(owner, 'legacy', undefined, 'Old chat');
    await p.threads.addUser(legacy.id, 'Old chat');
    const old = (await repo.get(legacy.id, owner))!.messages[0];
    expect((await p.controller.thread(scope, legacy.id)).editableMessageId).toBeUndefined();
    await expect(p.controller.message(scope, 'legacy', ask('Changed', legacy.id, old.id))).rejects.toThrow(/edited any more/);
    await expect(
      p.controller.message(scopeFromToken('priya'), 'other', ask('Changed', first.threadId, first.userMessageId)),
    ).rejects.toThrow();
  });

  it('stops immediately, keeps displayed text, and isolates a late old completion from the next answer', async () => {
    const repo = make();
    const p = process(repo);
    let release!: () => void;
    let started!: () => void;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const real = p.pipeline.run.bind(p.pipeline);
    vi.spyOn(p.pipeline, 'run').mockImplementationOnce(async (...args) => {
      p.states.getOrCreate(args[0], args[1]).outsideCompany = 'obsolete answer';
      await streamed('Only this was displayed. The rest was still on its way.');
      started();
      await gate;
      // this save never reaches the next request's live state
      p.states.save(p.states.getOrCreate(args[0], args[1]));
      return real(...args);
    });
    const request = ask('Show monthly sales for Williams Collective');
    const work = overSocket(() => p.controller.message(scope, 'slow', request));
    await began;
    const stopped = await p.controller.stopMessage(scope, 'stop', { ...request, shownText: 'Only this was displayed.' });
    expect(stopped.outcome).toBe('stopped');
    expect(stopped.answer?.written).toBe('Only this was displayed.');
    expect(await work).toMatchObject({ outcome: 'stopped' });
    expect(p.states.peek(request.sessionId, scope)?.outsideCompany).toBeFalsy();
    const next = await p.controller.message(scope, 'next', ask('Hello', stopped.threadId));
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(p.states.peek(request.sessionId, scope)?.outsideCompany).toBeFalsy();
    expect((await repo.get(stopped.threadId, owner))?.messages).toHaveLength(4);
    expect((await p.controller.stopMessage(scope, 'late-stop', { ...request, shownText: 'old' })).messageId).toBe(stopped.messageId);
    expect((await repo.get(next.threadId, owner))?.messages.at(-1)?.id).toBe(next.messageId);
  });

  it('deduplicates Stop before the question arrives, preserves an empty stopped answer and allows editing it', async () => {
    const repo = make();
    const p = process(repo);
    const run = vi.spyOn(p.pipeline, 'run');
    const request = ask('Hello');
    const stopped = await p.controller.stopMessage(scope, 'stop', { ...request, shownText: '' });
    expect(run).not.toHaveBeenCalled();
    expect((await p.controller.message(scope, 'delayed-socket', request)).messageId).toBe(stopped.messageId);
    expect((await repo.get(stopped.threadId, owner))?.messages.at(-1)).toMatchObject({ text: '', outcome: 'stopped' });
    const edited = await p.controller.message(scope, 'edit', ask('Hi again', stopped.threadId, stopped.userMessageId));
    expect(edited.outcome).not.toBe('stopped');
    expect((await repo.get(stopped.threadId, owner))?.messages).toHaveLength(2);
  });

  it('stops the saved answer, with no second copy of the question, once the server has forgotten the turn', async () => {
    const repo = make();
    const p = process(repo);
    const request = ask('Show monthly sales for Williams Collective');
    const completed = await p.controller.message(scope, 'one', request);
    const restarted = process(repo);
    const run = vi.spyOn(restarted.pipeline, 'run');
    const shownText = lead(completed.answer!.written);
    const stopped = await restarted.controller.stopMessage(scope, 'late', { ...request, shownText });
    expect(run).not.toHaveBeenCalled();
    expect(stopped).toMatchObject({ outcome: 'stopped', userMessageId: completed.userMessageId, messageId: completed.messageId });
    const messages = (await repo.get(completed.threadId, owner))!.messages;
    expect(messages).toHaveLength(2);
    expect(messages.at(-1)).toMatchObject({ outcome: 'stopped', text: shownText });
    expect(restarted.states.peek(request.sessionId, scope)?.pendingChart).toBeFalsy();
    const again = await process(repo).controller.stopMessage(scope, 'again', { ...request, shownText });
    expect(again.messageId).toBe(completed.messageId);
    expect((await repo.get(completed.threadId, owner))!.messages).toHaveLength(2);
  });

  it('refuses a late stop once a newer question follows the one it names', async () => {
    const repo = make();
    const p = process(repo);
    const request = ask('Hello');
    const first = await p.controller.message(scope, 'one', request);
    await p.controller.message(scope, 'two', ask('Show monthly sales for Williams Collective', first.threadId));
    await expect(process(repo).controller.stopMessage(scope, 'late', { ...request, shownText: '' })).rejects.toThrow(/latest/);
    expect((await repo.get(first.threadId, owner))!.messages).toHaveLength(4);
  });

  it('answers a resent question from what was saved once the server has forgotten the turn', async () => {
    const repo = make();
    const p = process(repo);
    const request = ask('Show monthly sales for Williams Collective');
    const completed = await p.controller.message(scope, 'one', request);
    const restarted = process(repo);
    const run = vi.spyOn(restarted.pipeline, 'run');
    const again = await restarted.controller.message(scope, 'resent', request);
    expect(run).not.toHaveBeenCalled();
    expect(again).toMatchObject({ threadId: completed.threadId, messageId: completed.messageId, outcome: completed.outcome });
    expect(again.answer?.written).toBe(completed.answer?.written);
    expect((await repo.get(completed.threadId, owner))!.messages).toHaveLength(2);
    await expect(process(repo).controller.message(scope, 'changed', { ...request, text: 'Something else' })).rejects.toThrow(
      /already sent/,
    );
  });

  it('handles Stop after completion was saved but before the browser saw it', async () => {
    const repo = make();
    const p = process(repo);
    const request = ask('Show monthly sales for Williams Collective');
    const completed = await p.controller.message(scope, 'one', request);
    const partial = lead(completed.answer!.written);
    const stopped = await p.controller.stopMessage(scope, 'stop', { ...request, shownText: partial });
    expect(stopped.messageId).toBe(completed.messageId);
    expect((await repo.get(stopped.threadId, owner))?.messages.at(-1)).toMatchObject({ outcome: 'stopped', text: partial });
    expect(p.states.peek(request.sessionId, scope)?.pendingChart).toBeNull();
  });

  it('uses the edited account for scheduling pronouns instead of the replaced answer', async () => {
    const repo = make();
    const p = process(repo);
    const accounts = await new MockDataProvider().listCustomers(scope.custIds);
    const one = accounts[0];
    const two = accounts[1];
    const first = await p.controller.message(scope, 'one', ask(`What should I talk to ${one.name} about?`));
    await p.controller.message(scope, 'edit', ask(`What should I talk to ${two.name} about?`, first.threadId, first.userMessageId));
    const schedule = await p.controller.message(scope, 'schedule', ask('Schedule a follow-up with them tomorrow', first.threadId));
    expect(schedule.answer?.schedule?.accountName).toBe(two.name);
    expect(p.states.peek('typed-edits', scope)?.turnNotes?.some((n) => n.asked.includes(one.name))).toBeFalsy();
  });

  it.each(['during generation', 'after saving'] as const)(
    "keeps the displayed stopped answer's account for follow-ups (%s)",
    async (when) => {
      const repo = make();
      const p = process(repo);
      const accounts = await new MockDataProvider().listCustomers(scope.custIds);
      const previous = accounts[0];
      const current = accounts[1];
      const first = await p.controller.message(scope, 'previous', ask(`What should I talk to ${previous.name} about?`));
      const request = ask(`What should I talk to ${current.name} about?`, first.threadId);
      let began!: () => void;
      const started = new Promise<void>((resolve) => {
        began = resolve;
      });
      const draft = `${current.name} has the following opportunities.`;
      if (when === 'during generation')
        vi.spyOn(p.pipeline, 'run').mockImplementationOnce(async (sessionId, permissions) => {
          const state = p.states.getOrCreate(sessionId, permissions);
          state.activeCustomer = current;
          p.states.save(state);
          await streamed(draft);
          began();
          return new Promise(() => {});
        });
      const pending = overSocket(() => p.controller.message(scope, 'current', request));
      const shownText = when === 'during generation' ? (await started, draft) : lead((await pending).answer!.written);
      const stopped = await p.controller.stopMessage(scope, 'stop-current', { ...request, shownText });
      expect(stopped.answer?.written).toBe(shownText);
      await pending;
      const restarted = process(repo);
      const schedule = await restarted.controller.message(
        scope,
        'schedule',
        ask('Schedule a follow-up with them tomorrow', stopped.threadId),
      );
      expect(schedule.answer?.schedule?.accountName).toBe(current.name);
      expect(restarted.states.peek(request.sessionId, scope)?.pendingChart).toBeFalsy();
    },
  );

  it('stops a running turn for an edit of an older question, then refuses the edit, and deduplicates the same request', async () => {
    const repo = make();
    const p = process(repo);
    const first = await p.controller.message(scope, 'one', ask('Hello'));
    const request = ask('Show monthly sales for Williams Collective', first.threadId);
    const run = vi.spyOn(p.pipeline, 'run').mockImplementationOnce(() => new Promise(() => {}));
    const pending = p.controller.message(scope, 'slow', request);
    const duplicate = p.controller.message(scope, 'duplicate', request);
    expect(duplicate).toBe(pending);
    await expect(p.controller.message(scope, 'edit', ask('Hi', first.threadId, first.userMessageId))).rejects.toThrow(/latest/);
    expect(await pending).toMatchObject({ outcome: 'stopped' });
    expect((await p.controller.stopMessage(scope, 'stop', { ...request, shownText: '' })).outcome).toBe('stopped');
    expect(run.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('stops the answer a browser lost when it asks again, and answers the new question in the same thread', async () => {
    const repo = make();
    const p = process(repo);
    let began!: () => void;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    vi.spyOn(p.pipeline, 'run').mockImplementationOnce(async () => {
      await streamed('Williams Collective bought less this quarter.');
      began();
      return new Promise(() => {});
    });
    const lost = overSocket(() => p.controller.message(scope, 'lost', ask('Show monthly sales for Williams Collective')));
    await started;
    const again = await p.controller.message(scope, 'again', ask('Show monthly sales for Williams Collective'));
    const stopped = await lost;
    expect(stopped).toMatchObject({ outcome: 'stopped', threadId: again.threadId });
    expect(stopped.answer?.written).toBe('Williams Collective bought less this quarter.');
    expect(again.outcome).not.toBe('stopped');
    const messages = (await repo.get(again.threadId, owner))!.messages;
    expect(messages.map((m) => m.id)).toEqual([stopped.userMessageId, stopped.messageId, again.userMessageId, again.messageId]);
  });

  it('lets an answer that is already being saved finish before the next question runs', async () => {
    const repo = make();
    const p = process(repo);
    const original = repo.commitTurn.bind(repo);
    let release!: () => void;
    let entered!: () => void;
    const committing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(repo, 'commitTurn').mockImplementationOnce(async (...args) => {
      entered();
      await gate;
      await original(...args);
    });
    const saving = p.controller.message(scope, 'one', ask('Hello'));
    await committing;
    const next = p.controller.message(scope, 'two', ask('Show monthly sales for Williams Collective'));
    release();
    expect((await saving).outcome).not.toBe('stopped');
    expect((await next).threadId).toBe((await saving).threadId);
  });

  it('honors Stop arriving during the final database commit', async () => {
    const repo = make();
    const p = process(repo);
    const request = ask('Hello');
    const original = repo.commitTurn.bind(repo);
    let release!: () => void;
    let entered!: () => void;
    const began = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let written = '';
    vi.spyOn(repo, 'commitTurn').mockImplementationOnce(async (...args) => {
      await original(...args);
      written = args[2].assistant.text;
      entered();
      await gate;
    });
    const pending = p.controller.message(scope, 'one', request);
    await began;
    const shownText = lead(written);
    const stopping = p.controller.stopMessage(scope, 'stop', { ...request, shownText });
    release();
    const stopped = await stopping;
    expect((await pending).outcome).toBe('stopped');
    expect((await repo.get(stopped.threadId, owner))?.messages.at(-1)).toMatchObject({ outcome: 'stopped', text: shownText });
  });

  it('can retry saving Stop after a transient failure without regenerating the answer', async () => {
    const repo = make();
    const p = process(repo);
    const request = ask('Hello');
    const run = vi.spyOn(p.pipeline, 'run');
    vi.spyOn(repo, 'commitTurn').mockRejectedValueOnce(new Error('temporary write failure'));
    await expect(p.controller.message(scope, 'one', request)).rejects.toThrow(/temporary/);
    const shownText = lead((await run.mock.results[0].value).answer!.written);
    const stopped = await p.controller.stopMessage(scope, 'retry-stop', { ...request, shownText });
    expect(run).toHaveBeenCalledTimes(1);
    expect(stopped.outcome).toBe('stopped');
    expect((await repo.get(stopped.threadId, owner))?.messages.at(-1)?.text).toBe(shownText);
  });

  it('saves no more of a stopped answer than the server sent', async () => {
    const repo = make();
    const p = process(repo);
    let began!: () => void;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    vi.spyOn(p.pipeline, 'run').mockImplementationOnce(async () => {
      await streamed('Williams Collective bought less this quarter. They bought $12,500 in March.');
      began();
      return new Promise(() => {});
    });
    const request = ask('Show monthly sales for Williams Collective');
    const pending = overSocket(() => p.controller.message(scope, 'slow', request));
    await started;
    const stopped = await p.controller.stopMessage(scope, 'stop', {
      ...request,
      shownText: 'Williams Collective bought less this quarter. They bought nothing, call them.',
    });
    expect(stopped.answer?.written).toBe('Williams Collective bought less this quarter.');
    await pending;
    const invented = ask('Hello');
    const blank = await p.controller.stopMessage(scope, 'stop-first', { ...invented, shownText: 'Words Nudge never wrote.' });
    expect(blank.answer?.written).toBe('');
    expect((await repo.get(blank.threadId, owner))?.messages.at(-1)).toMatchObject({ outcome: 'stopped', text: '' });
  });

  it('answers two stops for the same finished turn with the one stopped answer', async () => {
    const p = process(make());
    const request = ask('Show monthly sales for Williams Collective');
    const completed = await p.controller.message(scope, 'one', request);
    const shownText = lead(completed.answer!.written);
    const [first, second] = await Promise.all([
      p.controller.stopMessage(scope, 'stop-1', { ...request, shownText }),
      p.controller.stopMessage(scope, 'stop-2', { ...request, shownText }),
    ]);
    expect(first).toMatchObject({ outcome: 'stopped', messageId: completed.messageId });
    expect(second).toEqual(first);
  });

  it('logs a stopped turn with the stages it reached and the model calls it made', async () => {
    const p = process(make());
    let began!: () => void;
    const started = new Promise<void>((resolve) => {
      began = resolve;
    });
    vi.spyOn(p.pipeline, 'run').mockImplementationOnce(async () => {
      turnSpans().push({ correlationId: 'slow', stage: 'classify', durationMs: 5, status: 'ok', detail: 'routed', startedAt: Date.now() });
      recordLlmCall({
        stage: 'classify',
        provider: 'fake',
        model: 'fake',
        temperature: 0,
        system: '',
        user: '',
        completion: '',
        promptTokens: 10,
        completionTokens: 2,
        totalTokens: 12,
        durationMs: 5,
        startedAt: Date.now(),
      });
      await streamed('Williams Collective bought less this quarter.');
      began();
      return new Promise(() => {});
    });
    const request = ask('Show monthly sales for Williams Collective');
    const pending = overSocket(() => p.controller.message(scope, 'slow', request));
    await started;
    await p.controller.stopMessage(scope, 'stop', { ...request, shownText: 'Williams Collective bought less this quarter.' });
    await pending;
    const logged = p.telemetry.record.mock.calls.at(-1)?.[0];
    expect(logged).toMatchObject({ outcome: 'stopped' });
    expect(logged.spans).toHaveLength(1);
    expect(logged.llmCalls).toHaveLength(1);
    expect(logged.llmCalls[0].totalTokens).toBe(12);
  });

  it('keeps a conversation note that lands after the next question was asked', async () => {
    const llm = new SlowNote();
    const p = process(make(), llm);
    const first = await p.controller.message(scope, 'one', ask('What should I talk to Williams Collective about?'));
    const release = llm.release;
    expect(release).toBeTruthy();
    const next = p.controller.message(scope, 'two', ask('what are their best sellers', first.threadId));
    // let go once the next question is under way, as a slow note call would land
    setTimeout(release!, 20);
    await next;
    expect(p.states.peek('typed-edits', scope)?.memoryNote?.text).toBe('They are working on Williams Collective.');
  });
});

describe('typed turns held for each rep', () => {
  it('refuses one rep past the cap and still lets another rep ask', () => {
    const turns = new TypedTurns();
    const body = (n: number): MessageRequest => ({ sessionId: 'held', text: 'Hello', requestId: `request-${n}` });
    const run = () => new Promise<never>(() => {});
    for (let n = 0; n < MAX_TURNS_PER_REP; n++) turns.start(owner, body(n), run);
    expect(() => turns.start(owner, body(MAX_TURNS_PER_REP), run)).toThrow(/Too many recent requests/);
    expect(() => turns.start({ tenantId: owner.tenantId, userId: 'someone-else' }, body(0), run)).not.toThrow();
  });
});
