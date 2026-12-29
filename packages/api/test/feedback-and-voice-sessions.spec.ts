import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { FeedbackController } from '../src/feedback/feedback.controller';
import type { FeedbackRow, FeedbackWriter } from '../src/feedback/feedback.writer';
import { VoiceSessionTracker } from '../src/realtime/voice-session.tracker';
import type { VoiceSessionRow, VoiceSessionWriter } from '../src/realtime/voice-session.writer';
import { scopeFromToken } from '../src/auth/permission';
import type { AnswerFeedbackRequest } from '@nudge/shared';

class CapturingFeedback implements FeedbackWriter {
  readonly rows: FeedbackRow[] = [];
  async record(row: FeedbackRow): Promise<void> {
    this.rows.push(row);
  }
}

class CapturingVoice implements VoiceSessionWriter {
  readonly rows: VoiceSessionRow[] = [];
  record(row: VoiceSessionRow): void {
    this.rows.push(row);
  }
}

const body = (over: Partial<AnswerFeedbackRequest>): AnswerFeedbackRequest => ({ rating: 1, ...over }) as AnswerFeedbackRequest;

describe('a rep can say an answer was wrong', () => {
  it('records the rating against the turn and the signed-in rep', async () => {
    const writer = new CapturingFeedback();
    await new FeedbackController(writer).submit(scopeFromToken('priya'), 'corr-1', body({ rating: -1 }));
    expect(writer.rows).toHaveLength(1);
    expect(writer.rows[0].rating).toBe(-1);
    expect(writer.rows[0].correlationId).toBe('corr-1');
    // never taken from the body, or one rep could file feedback as another
    expect(writer.rows[0].userId).toBe(scopeFromToken('priya').userId);
  });

  it('refuses a rating that is not one of the three', async () => {
    const writer = new CapturingFeedback();
    await expect(new FeedbackController(writer).submit(scopeFromToken('priya'), 'c', body({ rating: 5 as never }))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(writer.rows).toHaveLength(0);
  });

  it('drops a reason outside the list rather than storing it, so counting them keeps meaning something', async () => {
    const writer = new CapturingFeedback();
    await new FeedbackController(writer).submit(scopeFromToken('priya'), 'c', body({ rating: -1, reason: 'because I say so' as never }));
    expect(writer.rows[0].reason).toBeNull();
  });

  it('caps a typed comment before it reaches the database', async () => {
    const writer = new CapturingFeedback();
    await new FeedbackController(writer).submit(scopeFromToken('priya'), 'c', body({ rating: -1, comment: 'x'.repeat(5000) }));
    expect((writer.rows[0].comment ?? '').length).toBe(1000);
  });
});

describe('a voice conversation is one row, written when it ends', () => {
  it('counts the turns, the tool calls and the figures that had no source', () => {
    const writer = new CapturingVoice();
    const tracker = new VoiceSessionTracker(writer);
    tracker.start('s1', { tenantId: '1002', userId: 'u-priya', voice: 'echo', language: 'en' });
    tracker.toolCall('s1');
    tracker.toolCall('s1');
    tracker.spoke('s1', true, true);
    // one spoken line said a figure that was never served, which is the failure the whole grounding design exists to catch
    tracker.spoke('s1', true, false);
    // a line with nothing to check against counts as a turn and not as a check
    tracker.spoke('s1', false, true);

    expect(writer.rows).toHaveLength(0);
    tracker.end('s1', 'user_stopped');

    const row = writer.rows[0];
    expect(row.turnCount).toBe(3);
    expect(row.toolCallCount).toBe(2);
    expect(row.figuresChecked).toBe(2);
    expect(row.figuresUnsupported).toBe(1);
    expect(row.endReason).toBe('user_stopped');
    expect(row.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('writes nothing twice, so a browser that says stop more than once files one conversation', () => {
    const writer = new CapturingVoice();
    const tracker = new VoiceSessionTracker(writer);
    tracker.start('s2', { tenantId: '1002', userId: 'u', voice: null, language: null });
    tracker.end('s2', 'user_stopped');
    tracker.end('s2', 'user_stopped');
    expect(writer.rows).toHaveLength(1);
  });

  it('ignores counts for a session it never saw, since a stale caller must not create one', () => {
    const writer = new CapturingVoice();
    const tracker = new VoiceSessionTracker(writer);
    tracker.toolCall('ghost');
    tracker.spoke('ghost', true, false);
    tracker.end('ghost', 'user_stopped');
    expect(writer.rows).toHaveLength(0);
  });
});
