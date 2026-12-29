import { Injectable, Logger } from '@nestjs/common';
import sql from 'mssql';
import { FEEDBACK_COMMENT_LIMIT } from '@nudge/shared';
import type { AnswerFeedbackRequest } from '@nudge/shared';
import { qualified } from '../data/app-table-names';
import type { AppSqlPool } from '../data/app-sql-pool';

export const FEEDBACK_WRITER = Symbol('FEEDBACK_WRITER');

export interface FeedbackRow extends AnswerFeedbackRequest {
  tenantId: string;
  userId: string;
}

export interface FeedbackWriter {
  record(row: FeedbackRow): Promise<void>;
}

@Injectable()
export class NoopFeedbackWriter implements FeedbackWriter {
  private readonly logger = new Logger('feedback');

  async record(row: FeedbackRow): Promise<void> {
    this.logger.log(`feedback ${row.rating} from ${row.userId}${row.reason ? `, ${row.reason}` : ''}`);
  }
}

@Injectable()
export class SqlFeedbackWriter implements FeedbackWriter {
  constructor(private readonly pool: AppSqlPool) {}

  async record(row: FeedbackRow): Promise<void> {
    const pool = await this.pool.connect();
    await pool
      .request()
      // a message id the caller made up would fail the foreign key, which is wanted, since the alternative is a silent orphan
      .input('messageId', sql.UniqueIdentifier, row.messageId ?? null)
      .input('correlationId', sql.NVarChar(64), row.correlationId ?? null)
      .input('tenantId', sql.NVarChar(50), row.tenantId)
      .input('userId', sql.NVarChar(100), row.userId)
      .input('rating', sql.SmallInt, row.rating)
      .input('reason', sql.NVarChar(100), row.reason ?? null)
      .input('comment', sql.NVarChar(sql.MAX), row.comment?.slice(0, FEEDBACK_COMMENT_LIMIT) ?? null)
      .query(
        `INSERT INTO ${qualified('answerFeedback')}
           (MessageId, CorrelationId, TenantId, UserId, Rating, Reason, Comment)
         VALUES
           (@messageId, @correlationId, @tenantId, @userId, @rating, @reason, @comment)`,
      );
  }
}
