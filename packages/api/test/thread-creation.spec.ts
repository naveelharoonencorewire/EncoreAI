import { describe, it, expect } from 'vitest';
import type { MessageRequest } from '@nudge/shared';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { EntityContext } from '../src/data/entity-context.service';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { TelemetryService } from '../src/common/telemetry.service';
import { TranscriptLog } from '../src/common/transcript.log';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

const silentTelemetry = { record: () => {} } as unknown as TelemetryService;
const silentTranscript = { append: () => {} } as unknown as TranscriptLog;

function realPipeline(): PipelineService {
  return buildPipeline();
}

function build(pipeline: PipelineService): { controller: ConversationController; store: ThreadStore } {
  const store = new ThreadStore(new InMemoryThreadRepository());
  return {
    controller: new ConversationController(
      pipeline,
      store,
      silentTelemetry,
      silentTranscript,
      new MockDataProvider(),
      new EntityContext(0),
    ),
    store,
  };
}

const ask = (text: string): MessageRequest => ({ sessionId: 's1', text });

describe('a thread only exists once there is something in it', () => {
  it('leaves no empty thread behind when the request dies mid-flight', async () => {
    const dying = {
      run: () => Promise.reject(new Error('server reloaded mid-request')),
    } as unknown as PipelineService;
    const { controller, store } = build(dying);

    await expect(controller.message(scopeFromToken('priya'), 'c1', ask('Brief me on Williams Collective'))).rejects.toThrow();

    // an abandoned request must not leave a msgs=0 row in the rep's history forever
    expect(await store.listForUser({ tenantId: '1001', userId: 'u-priya' })).toHaveLength(0);
  });

  it('creates the thread and both messages once the answer is ready', async () => {
    const { controller, store } = build(realPipeline());
    const res = await controller.message(scopeFromToken('priya'), 'c1', ask('Brief me on Williams Collective'));

    const history = await store.listForUser({ tenantId: '1001', userId: 'u-priya' });
    expect(history).toHaveLength(1);
    expect(history[0].messageCount).toBe(2);

    const thread = await store.get(res.threadId, { tenantId: '1001', userId: 'u-priya' });
    expect(thread?.messages[0].role).toBe('user');
    expect(thread?.messages[1].role).toBe('assistant');
  });

  it("stamps the rep's message with when they asked, not when the answer landed", async () => {
    const { controller, store } = build(realPipeline());
    const before = new Date().toISOString();
    const res = await controller.message(scopeFromToken('priya'), 'c1', ask('Brief me on Williams Collective'));

    const thread = await store.get(res.threadId, { tenantId: '1001', userId: 'u-priya' });
    const asked = thread!.messages[0].at;
    // the thread is written after the pipeline runs, so the question would otherwise carry the answer's timestamp
    expect(asked >= before).toBe(true);
    expect(asked <= thread!.messages[1].at).toBe(true);
  });

  it('carries on an existing thread rather than starting a second one', async () => {
    const { controller, store } = build(realPipeline());
    const first = await controller.message(scopeFromToken('priya'), 'c1', ask('Brief me on Williams Collective'));
    await controller.message(scopeFromToken('priya'), 'c2', {
      sessionId: 's1',
      threadId: first.threadId,
      text: 'What about their orders?',
    });

    const history = await store.listForUser({ tenantId: '1001', userId: 'u-priya' });
    expect(history).toHaveLength(1);
    expect(history[0].messageCount).toBe(4);
  });
});
