import { describe, it, expect } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { AnswerFeedbackRequest } from '@nudge/shared';
import { FeedbackController } from '../src/feedback/feedback.controller';
import type { FeedbackRow, FeedbackWriter } from '../src/feedback/feedback.writer';
import type { InteractionLogWriter } from '../src/common/interaction-log.writer';
import { scopeFromToken } from '../src/auth/permission';

// a rep rates only their own answers, so an id learned from someone else's turn is refused and nothing is written under it

class CapturingFeedback implements FeedbackWriter {
  readonly rows: FeedbackRow[] = [];
  async record(row: FeedbackRow): Promise<void> {
    this.rows.push(row);
  }
}

const priya = scopeFromToken('priya');
const turns = [{ tenantId: priya.tenantId, userId: priya.userId, correlationId: 'priya-turn', messageId: null as string | null }];

const log = (answer: boolean | null | 'lookup' = 'lookup'): InteractionLogWriter => ({
  record: () => undefined,
  lastCustomer: async () => null,
  madeBy: async (owner, turn) =>
    answer === 'lookup'
      ? turns.some((t) => t.tenantId === owner.tenantId && t.userId === owner.userId && t.correlationId === turn.correlationId)
      : answer,
});

const body = (over: Partial<AnswerFeedbackRequest>): AnswerFeedbackRequest => ({ rating: -1, ...over }) as AnswerFeedbackRequest;

describe('feedback names a turn', () => {
  it('is written for a turn the rep made', async () => {
    const writer = new CapturingFeedback();
    await new FeedbackController(writer, log()).submit(priya, 'req-1', body({ correlationId: 'priya-turn' }));
    expect(writer.rows.map((r) => r.correlationId)).toEqual(['priya-turn']);
  });

  it("is refused for another rep's turn, and nothing is written", async () => {
    const writer = new CapturingFeedback();
    const marcus = scopeFromToken('marcus');
    await expect(
      new FeedbackController(writer, log()).submit(marcus, 'req-2', body({ correlationId: 'priya-turn' })),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(writer.rows).toHaveLength(0);
  });

  it('is refused for a message id the log has under nobody of theirs', async () => {
    const writer = new CapturingFeedback();
    await expect(
      new FeedbackController(writer, log(false)).submit(priya, 'req-3', body({ messageId: '00000000-0000-0000-0000-000000000001' })),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(writer.rows).toHaveLength(0);
  });

  it('is written when there is no log to ask, as offline', async () => {
    const writer = new CapturingFeedback();
    await new FeedbackController(writer, log(null)).submit(priya, 'req-4', body({ correlationId: 'priya-turn' }));
    await new FeedbackController(writer).submit(priya, 'req-5', body({ correlationId: 'anything' }));
    expect(writer.rows).toHaveLength(2);
  });

  it("is refused when an id the log can't read would make the check come back empty", async () => {
    const writer = new CapturingFeedback();
    const marcus = scopeFromToken('marcus');
    const unreadable = [
      { correlationId: 'priya-turn', messageId: 'not-a-guid' },
      { correlationId: 'priya-turn' + 'x'.repeat(80) },
      { correlationId: 42 as unknown as string },
    ];
    for (const ids of unreadable) {
      await expect(new FeedbackController(writer, log(null)).submit(marcus, 'req-7', body(ids))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(writer.rows).toHaveLength(0);
  });

  it('asks nothing when the body names no turn, since the request is its own', async () => {
    const writer = new CapturingFeedback();
    await new FeedbackController(writer, log(false)).submit(priya, 'req-6', body({}));
    expect(writer.rows.map((r) => r.correlationId)).toEqual(['req-6']);
  });
});
