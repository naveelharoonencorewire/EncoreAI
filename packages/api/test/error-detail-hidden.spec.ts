import { describe, it, expect, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { ConversationController, spansForTheBrowser } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ProgressBoard } from '../src/common/progress';
import { scopeFromToken } from '../src/auth/permission';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { pipeline } from './support/pipeline';

// the reason a turn failed names the database host and the login, which the browser must never be handed

const FAULT = 'Failed to connect to 10.20.30.40:1433 as nudge_reader';

class Unreachable extends FakeLlmProvider {
  override async classify(): Promise<never> {
    throw new Error(FAULT);
  }
}

function controller(): ConversationController {
  const data = new MockDataProvider();
  return new ConversationController(
    pipeline({ classifierLlm: new Unreachable(), data }),
    new ThreadStore(new InMemoryThreadRepository()),
    { record: () => {} } as unknown as TelemetryService,
    { append: () => {} } as unknown as TranscriptLog,
    data,
    new EntityContext(0),
    new ProgressBoard(),
  );
}

describe('a turn that fails on a connection error', () => {
  it('answers with the usual error line and hands the browser no host or login', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const r = await controller().message(scopeFromToken('priya'), 'corr', {
      sessionId: 's',
      text: 'What were Williams Collective sales last year?',
    });
    expect(r.outcome).toBe('error');
    const body = JSON.stringify(r);
    expect(body).not.toContain('10.20.30.40');
    expect(body).not.toContain('nudge_reader');
    expect(r.spans.some((s) => s.status === 'error')).toBe(true);
    // the reason is kept, in the server's own log
    expect(logged.mock.calls.flat().join(' ')).toContain(FAULT);
    logged.mockRestore();
  });
});

describe('the spans a typed answer returns', () => {
  it('keep every stage and its timing, and drop the reason only from a failed one', () => {
    const spans = [
      { correlationId: 'c', stage: 'tool' as const, durationMs: 12, status: 'ok' as const, detail: 'GetRevenueSummary', startedAt: 1 },
      {
        correlationId: 'c',
        stage: 'answer_gen' as const,
        durationMs: 0,
        status: 'error' as const,
        detail: `the trade half failed: ${FAULT}`,
        startedAt: 2,
      },
    ];
    const out = spansForTheBrowser(spans);
    expect(out[0]).toEqual(spans[0]);
    expect(out[1].status).toBe('error');
    expect(out[1].detail).not.toContain('10.20.30.40');
  });
});
