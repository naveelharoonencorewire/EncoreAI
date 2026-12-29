import { describe, it, expect } from 'vitest';
import { CHECKING_THE_TRADE, lookingUpWith, searchingPublished, tradeCacheKey, WORKING_OUT_A_RECOMMENDATION } from '@nudge/shared';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { beginWebSearch, ProgressBoard, progressKey, reportProgress, withProgress } from '../src/common/progress';
import type { PipelineService } from '../src/pipeline/pipeline.service';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { scopeFromToken } from '../src/auth/permission';

const silentTelemetry = { record: () => {} } as unknown as TelemetryService;
const silentTranscript = { append: () => {} } as unknown as TranscriptLog;
const REQUEST = '6c1f2a9e-4b7d-4f0e-9a51-3d2c7e8b1a40';

// a pipeline that says it is searching, then lets the test look at the board before it answers
function searchingPipeline(whileSearching: () => void): PipelineService {
  return {
    noteWritten: async () => {},
    run: async () => {
      reportProgress(searchingPublished('Amazon AWS'));
      whileSearching();
      return {
        outcome: 'answered',
        answer: { spoken: 'done', written: 'done', factualClaims: [], suggestedTalkingPoints: [] },
        clarificationQuestion: null,
        clarificationOptions: [],
        asOf: null,
        intent: 'research',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans: [],
        llmCalls: [],
      };
    },
  } as unknown as PipelineService;
}

function controller(pipeline: PipelineService, board: ProgressBoard): ConversationController {
  return new ConversationController(
    pipeline,
    new ThreadStore(new InMemoryThreadRepository()),
    silentTelemetry,
    silentTranscript,
    new MockDataProvider(),
    new EntityContext(0),
    board,
  );
}

describe('what a slow typed answer is doing', () => {
  it("shows the rep their own question's stage while it runs, and nobody else's", async () => {
    const board = new ProgressBoard();
    const seen: Record<string, string | null> = {};
    const c = controller(
      searchingPipeline(() => {
        seen.mine = c.messageProgress(scopeFromToken('priya'), REQUEST).said;
        seen.theirs = c.messageProgress(scopeFromToken('marcus'), REQUEST).said;
      }),
      board,
    );
    await c.message(scopeFromToken('priya'), 'corr', { sessionId: 's', text: 'what is Amazon AWS doing', requestId: REQUEST });
    expect(seen.mine).toBe('Searching published sources on Amazon AWS');
    expect(seen.theirs).toBeNull();
    // gone once the answer is back
    expect(c.messageProgress(scopeFromToken('priya'), REQUEST).said).toBeNull();
  });

  it('answers as before when the browser sent no request id', async () => {
    const c = controller(
      searchingPipeline(() => {}),
      new ProgressBoard(),
    );
    const r = await c.message(scopeFromToken('priya'), 'corr', { sessionId: 's', text: 'what is Amazon AWS doing' });
    expect(r.outcome).toBe('answered');
  });

  it('shows only the owner whether an actual web search is still running', async () => {
    const owner = scopeFromToken('priya');
    const other = scopeFromToken('marcus');
    const c = controller(
      searchingPipeline(() => {
        expect(c.messageProgress(owner, REQUEST).searchingWeb).toBe(false);
        const endFirst = beginWebSearch();
        const endSecond = beginWebSearch();
        expect(c.messageProgress(owner, REQUEST).searchingWeb).toBe(true);
        expect(c.messageProgress(other, REQUEST).searchingWeb).toBe(false);
        endFirst();
        expect(c.messageProgress(owner, REQUEST).searchingWeb).toBe(true);
        endSecond();
        expect(c.messageProgress(owner, REQUEST).searchingWeb).toBe(false);
      }),
      new ProgressBoard(),
    );
    await c.message(owner, 'corr', { sessionId: 's', text: 'what is Amazon AWS doing', requestId: REQUEST });
    expect(c.messageProgress(owner, REQUEST).searchingWeb).toBe(false);
  });

  it('says a trade search is running, and says nothing when the trade answer is already held', async () => {
    const asked = 'what is the payback on LED high bays';
    const cache = new CacheService();
    const answers = new AnswerGenerationService(new FakeLlmProvider(), undefined, cache);
    const said: string[] = [];
    await withProgress(
      (s) => said.push(s),
      () => answers.industry(asked),
    );
    expect(said).toEqual([CHECKING_THE_TRADE]);
    said.length = 0;
    cache.set(tradeCacheKey(asked), { spoken: 'held', written: 'held', factualClaims: [], suggestedTalkingPoints: [] }, 60_000);
    await withProgress(
      (s) => said.push(s),
      () => answers.industry(asked),
    );
    expect(said).toEqual([]);
  });

  it('is a no op outside a request that asked to be told', () => {
    expect(() => reportProgress('anything')).not.toThrow();
  });
});

describe('the board', () => {
  it('forgets a question after five minutes', () => {
    const board = new ProgressBoard();
    let now = 1_000;
    board.now = () => now;
    board.start('k');
    board.set('k', 'Searching');
    expect(board.get('k')).toBe('Searching');
    now += 5 * 60_000;
    expect(board.get('k')).toBeNull();
  });

  it('keys only on a short plain id, so nothing odd is ever stored', () => {
    expect(progressKey('u-priya', REQUEST)).toBe(`u-priya|${REQUEST}`);
    expect(progressKey('u-priya', undefined)).toBeNull();
    expect(progressKey('u-priya', 'short')).toBeNull();
    expect(progressKey('u-priya', '../../etc/passwd')).toBeNull();
    expect(progressKey('u-priya', 'x'.repeat(65))).toBeNull();
  });
});

describe('the line for a spoken lookup', () => {
  it('names the search for the slow tools and nothing for the quick ones', () => {
    expect(lookingUpWith('LookUpPublished', 'Southwire')).toBe('Searching published sources on Southwire');
    expect(lookingUpWith('AskAboutTheTrade')).toBe(CHECKING_THE_TRADE);
    expect(lookingUpWith('RecommendForAccount')).toBe(WORKING_OUT_A_RECOMMENDATION);
    expect(lookingUpWith('GetCustomerBriefing')).toBeNull();
  });
});
