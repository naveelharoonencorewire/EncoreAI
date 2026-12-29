import { describe, expect, it } from 'vitest';
import type { Classification, GeneratedAnswer, MessageRequest } from '@nudge/shared';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { ConversationStateStore } from '../src/conversation/state.store';
import { stateFromSaved, stateToSave } from '../src/conversation/saved-state';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { ProgressBoard } from '../src/common/progress';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

const silentTelemetry = { record: () => {} } as unknown as TelemetryService;
const silentTranscript = { append: () => {} } as unknown as TranscriptLog;

// the live model reads "tell me about" an account as research, which is what puts the source choice to the rep
class ResearchingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  async classify(input: ClassifyInput): Promise<Classification> {
    if (!/williams collective/i.test(input.text)) return this.inner.classify(input);
    return {
      intent: 'research',
      confidence: 0.9,
      candidateIntents: ['research'],
      recommendedTool: null,
      entities: { customerName: 'Williams Collective' },
      researchSubject: 'Williams Collective',
      researchNeeds: 'background',
    } as unknown as Classification;
  }
  industry: LlmProvider['industry'] = (q) => this.inner.industry(q);
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  recommend: LlmProvider['recommend'] = (i) => this.inner.recommend(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
}

// one process: its own state held in memory, over a thread table that outlives it
function process(threads: ThreadStore): { controller: ConversationController; states: ConversationStateStore } {
  const states = new ConversationStateStore();
  const pipeline = buildPipeline({ llm: new ResearchingLlm(), state: states });
  const controller = new ConversationController(
    pipeline,
    threads,
    silentTelemetry,
    silentTranscript,
    new MockDataProvider(),
    new EntityContext(0),
    new ProgressBoard(),
    states,
  );
  return { controller, states };
}

const ask = (text: string, threadId?: string, sessionId = 's1'): MessageRequest => ({ sessionId, text, threadId });

const repos: Array<[string, () => ThreadRepository]> = [
  ['in-memory', () => new InMemoryThreadRepository()],
  ['sqlite', () => new SqliteThreadRepository(':memory:')],
];

describe.each(repos)('the conversation state outlives a restart (%s)', (_name, make) => {
  it('answers the source choice put before the restart', async () => {
    const threads = new ThreadStore(make());
    const before = process(threads);
    const scope = scopeFromToken('dana');
    const asked = await before.controller.message(scope, 'c1', ask('tell me about Williams Collective'));
    expect(asked.outcome).toBe('clarify');

    const after = process(threads);
    const picked = await after.controller.message(scope, 'c2', ask('their figures', asked.threadId));
    expect(picked.outcome).toBe('answered');
    expect(after.states.peek('s1', scope)?.activeCustomer?.name).toBe('Williams Collective');
    expect(after.states.peek('s1', scope)?.lastIntent).toBe('customer_briefing');
  });

  it('keeps one saved state per thread, the latest', async () => {
    const repo = make();
    const threads = new ThreadStore(repo);
    const { controller } = process(threads);
    const scope = scopeFromToken('dana');
    const first = await controller.message(scope, 'c1', ask('tell me about Williams Collective'));
    await controller.message(scope, 'c2', ask('their figures', first.threadId));
    const saved = await repo.latestState(first.threadId, { tenantId: scope.tenantId, userId: scope.userId });
    expect(JSON.parse(saved ?? '{}').state?.lastIntent).toBe('customer_briefing');
  });

  it('gives a thread state to its owner at its distributor only', async () => {
    const repo = make();
    const { controller } = process(new ThreadStore(repo));
    const scope = scopeFromToken('dana');
    const r = await controller.message(scope, 'c1', ask('tell me about Williams Collective'));
    expect(await repo.latestState(r.threadId, { tenantId: scope.tenantId, userId: scope.userId })).not.toBeNull();
    expect(await repo.latestState(r.threadId, { tenantId: scope.tenantId, userId: 'someone-else' })).toBeNull();
    expect(await repo.latestState(r.threadId, { tenantId: 'another', userId: scope.userId })).toBeNull();
  });
});

describe('a saved state', () => {
  it('still answers when the state cannot be saved or read', async () => {
    const repo = new InMemoryThreadRepository();
    repo.saveState = () => Promise.reject(new Error('no write permission'));
    repo.latestState = () => Promise.reject(new Error('no read permission'));
    const { controller } = process(new ThreadStore(repo));
    const scope = scopeFromToken('dana');
    const r = await controller.message(scope, 'c1', ask('Brief me on Williams Collective'));
    expect(r.answer).not.toBeNull();
    const again = await process(new ThreadStore(repo)).controller.message(scope, 'c2', ask('and their returns?', r.threadId));
    expect(again.outcome).not.toBe('error');
  });

  it('keeps only the account when the rep can now see a different set of accounts', () => {
    const scope = scopeFromToken('dana');
    const states = new ConversationStateStore();
    const held = states.getOrCreate('s1', scope);
    const account = { custId: scope.custIds[0], name: 'Williams Collective', customerType: null };
    held.activeCustomer = account;
    held.lastIntent = 'customer_briefing';
    held.recentAsked = ['brief me on Williams Collective'];
    const saved = stateToSave(held);

    const same = stateFromSaved(saved, 's2', scope);
    expect(same?.lastIntent).toBe('customer_briefing');
    expect(same?.sessionId).toBe('s2');
    expect(same?.permissionScope).toBe(scope);

    const narrower = { ...scope, custIds: scope.custIds.slice(0, 1) };
    const kept = stateFromSaved(saved, 's2', narrower);
    expect(kept?.activeCustomer).toEqual(account);
    expect(kept?.lastIntent).toBeNull();
    expect(kept?.recentAsked).toBeUndefined();

    const without = { ...scope, custIds: scope.custIds.slice(1) };
    expect(stateFromSaved(saved, 's2', without)?.activeCustomer).toBeNull();
  });

  it('holds no account ids, only a hash of the scope it was saved under', () => {
    const scope = scopeFromToken('dana');
    const held = new ConversationStateStore().getOrCreate('s1', scope);
    const saved = JSON.parse(stateToSave(held));
    expect(saved.state.permissionScope).toBeUndefined();
    expect(saved.scope).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads nothing from a payload it did not write', () => {
    const scope = scopeFromToken('dana');
    expect(stateFromSaved('not json', 's1', scope)).toBeNull();
    expect(stateFromSaved(JSON.stringify({ version: 1, scope: '1,2,3', state: {} }), 's1', scope)).toBeNull();
  });
});
