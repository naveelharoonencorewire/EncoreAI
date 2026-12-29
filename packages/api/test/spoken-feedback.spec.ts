import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { scopeFromToken } from '../src/auth/permission';
import { buildInteractionRow } from '../src/common/interaction-log';
import type { InteractionLogWriter } from '../src/common/interaction-log.writer';
import type { TraceEvent } from '../src/common/telemetry.service';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { FeedbackController } from '../src/feedback/feedback.controller';
import type { FeedbackRow } from '../src/feedback/feedback.writer';
import { spokenApp } from './support/spoken-app';

const scope = scopeFromToken('dana');

// the interaction log as the server writes it, from the turns the telemetry was handed
function logOf(record: ReturnType<typeof vi.fn>): InteractionLogWriter {
  const rows = () => record.mock.calls.map(([event]) => buildInteractionRow(event as TraceEvent, (event as TraceEvent).entityId ?? ''));
  return {
    record: () => undefined,
    lastCustomer: async () => null,
    madeBy: async (owner, turn) =>
      rows().some((r) => r.tenantId === owner.tenantId && r.userId === owner.userId && r.correlationId === turn.correlationId),
  };
}

describe('the thumbs on a spoken answer', () => {
  it('name the turn of the lookup, which the rep who spoke it can rate', async () => {
    const a = spokenApp(new InMemoryThreadRepository(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { result } = await a.say(session.sessionId, 'What are the annual sales for Williams Collective?');
    expect(result.correlationId).toBe('voice-turn');

    const rows: FeedbackRow[] = [];
    const feedback = new FeedbackController(
      { record: async (row) => void rows.push(row) },
      logOf(a.telemetry.record as ReturnType<typeof vi.fn>),
    );
    await feedback.submit(scope, 'rating', { rating: 1, correlationId: result.correlationId });
    expect(rows.map((r) => [r.correlationId, r.userId, r.rating])).toEqual([['voice-turn', scope.userId, 1]]);

    for (const other of [
      { ...scope, userId: 'someone-else' },
      { ...scope, tenantId: 'another' },
    ])
      await expect(feedback.submit(other, 'rating', { rating: -1, correlationId: result.correlationId })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    expect(rows).toHaveLength(1);
  });
});
