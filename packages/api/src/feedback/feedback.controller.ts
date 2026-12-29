import { BadRequestException, Body, Controller, Inject, NotFoundException, Optional, Post, UseGuards } from '@nestjs/common';
import { FEEDBACK_COMMENT_LIMIT, isFeedbackRating, isFeedbackReason } from '@nudge/shared';
import type { AnswerFeedbackRequest, PermissionScope } from '@nudge/shared';
import { AuthGuard } from '../auth/auth.guard';
import { CorrelationId, CurrentScope } from '../common/request.decorators';
import { INTERACTION_LOG_WRITER } from '../common/interaction-log.writer';
import type { InteractionLogWriter } from '../common/interaction-log.writer';
import { FEEDBACK_WRITER } from './feedback.writer';
import type { FeedbackWriter } from './feedback.writer';

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// an id the log can't take fails its read, which reads as no log to ask and would let another rep's turn through
function checkable(turn: { correlationId: unknown; messageId: unknown }): boolean {
  const corr = turn.correlationId === null || (typeof turn.correlationId === 'string' && turn.correlationId.length <= 64);
  return corr && (turn.messageId === null || (typeof turn.messageId === 'string' && GUID.test(turn.messageId)));
}

@Controller('api/feedback')
export class FeedbackController {
  constructor(
    @Inject(FEEDBACK_WRITER) private readonly writer: FeedbackWriter,
    @Optional() @Inject(INTERACTION_LOG_WRITER) private readonly log?: InteractionLogWriter,
  ) {}

  @Post()
  @UseGuards(AuthGuard)
  async submit(
    @CurrentScope() scope: PermissionScope,
    @CorrelationId() correlationId: string,
    @Body() body: AnswerFeedbackRequest,
  ): Promise<{ ok: true }> {
    if (!isFeedbackRating(body.rating)) {
      throw new BadRequestException('rating must be 1, 0 or -1');
    }
    const reason = isFeedbackReason(body.reason) ? body.reason : null;
    const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, FEEDBACK_COMMENT_LIMIT) : null;
    const named = { correlationId: body.correlationId ?? null, messageId: body.messageId ?? null };
    if (!checkable(named)) throw new BadRequestException('correlationId or messageId is not one an answer carries');
    // a turn named in the body is checked against the log, or a rep who learns another's id could rate their answer
    if ((named.correlationId || named.messageId) && (await this.log?.madeBy(scope, named)) === false) {
      throw new NotFoundException('No such answer');
    }

    await this.writer.record({
      messageId: body.messageId ?? null,
      // so feedback on a replayed answer still points at the turn that produced it
      correlationId: body.correlationId ?? correlationId,
      rating: body.rating,
      reason,
      comment: comment || null,
      tenantId: scope.tenantId,
      userId: scope.userId,
    });
    return { ok: true };
  }
}
