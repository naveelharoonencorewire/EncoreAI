import { describe, it, expect, vi } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import type { CustomerRecord } from '../src/data/data-provider';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ProgressBoard } from '../src/common/progress';
import type { PipelineService } from '../src/pipeline/pipeline.service';
import type { VoiceTurn } from '../src/pipeline/pipeline-result';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { scopeFromToken } from '../src/auth/permission';

// a question a voice model wrote down and handed on, as GPT-Live does, reaches the pipeline as spoken so a misheard name is matched as heard

function recording(): { pipeline: PipelineService; voices: (VoiceTurn | undefined)[] } {
  const voices: (VoiceTurn | undefined)[] = [];
  const pipeline = {
    noteWritten: async () => {},
    run: async (_s: string, _scope: PermissionScope, _said: string, _c: string, _t?: string, voice?: VoiceTurn) => {
      voices.push(voice);
      return {
        outcome: 'answered',
        answer: { spoken: 'done', written: 'done', factualClaims: [], suggestedTalkingPoints: [] },
        clarificationQuestion: null,
        clarificationOptions: [],
        asOf: null,
        intent: 'revenue',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans: [],
        llmCalls: [],
      };
    },
  } as unknown as PipelineService;
  return { pipeline, voices };
}

function controller(pipeline: PipelineService, telemetry = { record: () => {} } as unknown as TelemetryService): ConversationController {
  return new ConversationController(
    pipeline,
    new ThreadStore(new InMemoryThreadRepository()),
    telemetry,
    { append: () => {} } as unknown as TranscriptLog,
    new MockDataProvider(),
    new EntityContext(0),
    new ProgressBoard(),
  );
}

describe('a question handed on by a voice model', () => {
  it('identifies the spoken turn as GPT Live and carries the session id to telemetry', async () => {
    const { pipeline, voices } = recording();
    const record = vi.fn();
    const withLiveWork = vi.fn((_session: string, _ctx: unknown, _request: string, work: () => Promise<unknown>) => work());
    const liveSessionId = '11111111-1111-4111-8111-111111111111';
    await controller(pipeline, { record, withLiveWork } as unknown as TelemetryService).message(scopeFromToken('priya'), 'corr', {
      sessionId: 's-live',
      text: 'How is Harbor doing?',
      spoken: true,
      liveSessionId,
    });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ liveSessionId }));
    expect(withLiveWork).toHaveBeenCalledWith(
      liveSessionId,
      expect.objectContaining({ userId: scopeFromToken('priya').userId, entityId: scopeFromToken('priya').tenantId }),
      'corr',
      expect.any(Function),
    );
    expect(voices[0]).toEqual({ heard: 'How is Harbor doing?', said: 'How is Harbor doing?', live: true });
    expect(() =>
      controller(pipeline).message(scopeFromToken('priya'), 'corr', { sessionId: 's', text: 'hello', liveSessionId: {} as never }),
    ).toThrow('Invalid liveSessionId');
  });
  it('runs as spoken, with the words as heard', async () => {
    const { pipeline, voices } = recording();
    const said = 'How is Harbor and Sons Electri doing?';
    await controller(pipeline).message(scopeFromToken('priya'), 'corr', { sessionId: 's1', text: said, spoken: true });
    expect(voices[0]).toEqual({ heard: said, said });
  });

  it('leaves a typed question typed', async () => {
    const { pipeline, voices } = recording();
    await controller(pipeline).message(scopeFromToken('priya'), 'corr', { sessionId: 's2', text: 'How is Harbor doing?' });
    await controller(pipeline).message(scopeFromToken('priya'), 'corr', { sessionId: 's3', text: 'How is Harbor doing?', spoken: false });
    expect(voices).toEqual([undefined, undefined]);
  });
});

describe('a name a transcript writes the way it sounds', () => {
  const scope = {
    tenantId: '1001',
    userId: 'u-probe',
    roles: ['rep'],
    custIds: [901],
    allowedCategories: ['Revenue'],
  } as unknown as PermissionScope;

  class CutShort extends MockDataProvider {
    override async listCustomers(): Promise<CustomerRecord[]> {
      return [{ custId: 901, name: 'HARBOUR & SONS ELECTR', customerType: 'CONTRACTOR', aliases: [] }];
    }
  }

  it('is found when heard, where spelt it finds nothing', async () => {
    const resolver = new EntityResolutionService(new CutShort(), new CacheService());
    expect((await resolver.resolve('Harbor and Sons Electri', scope, 'text')).status).toBe('none');
    expect((await resolver.resolve('Harbor and Sons Electri', scope, 'voice')).customer?.name).toBe('HARBOUR & SONS ELECTR');
  });
});
