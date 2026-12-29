import { Injectable, Logger } from '@nestjs/common';
import sql from 'mssql';
import { NUDGE_APP_TABLES } from '../data/app-table-names';
import type { AppSqlPool } from '../data/app-sql-pool';
import { writingTenant } from '../data/writing-tenant';
import { buildInteractionRow } from './interaction-log';
import type { InteractionRow } from './interaction-log';
import type { TraceEvent } from './telemetry.service';

export const INTERACTION_LOG_WRITER = Symbol('INTERACTION_LOG_WRITER');

export interface LastCustomer {
  custId: number;
  name: string;
}

export interface InteractionLogWriter {
  record(event: TraceEvent): void;
  // never used without re-checking the caller can still see that account
  lastCustomer(owner: { tenantId: string; userId: string }, threadId: string): Promise<LastCustomer | null>;
  // null when there is no log to ask, which is not the same as a turn made by someone else
  madeBy(
    owner: { tenantId: string; userId: string },
    turn: { correlationId: string | null; messageId: string | null },
  ): Promise<boolean | null>;
}

@Injectable()
export class NoopInteractionLogWriter implements InteractionLogWriter {
  record(): void {
    // nothing to write to
  }

  async lastCustomer(): Promise<LastCustomer | null> {
    return null;
  }

  async madeBy(): Promise<boolean | null> {
    return null;
  }
}

@Injectable()
export class SqlInteractionLogWriter implements InteractionLogWriter {
  private readonly logger = new Logger('interaction-log');
  private failures = 0;

  constructor(private readonly pool: AppSqlPool) {}

  async lastCustomer(owner: { tenantId: string; userId: string }, threadId: string): Promise<LastCustomer | null> {
    try {
      const pool = await this.pool.connect();
      const r = await pool
        .request()
        .input('tenantId', sql.NVarChar(50), writingTenant(owner.tenantId))
        .input('userId', sql.NVarChar(100), owner.userId)
        .input('threadId', sql.UniqueIdentifier, threadId)
        .query<{ custId: number; name: string }>(
          `SELECT TOP 1 CustId AS custId, CustomerName AS name
             FROM [dbo].[${NUDGE_APP_TABLES.interactionLog}]
            WHERE TenantId = @tenantId AND UserId = @userId AND ThreadId = @threadId
              AND CustId IS NOT NULL AND CustomerName IS NOT NULL
            ORDER BY CreatedAt DESC`,
        );
      const row = r.recordset[0];
      return row ? { custId: Number(row.custId), name: String(row.name) } : null;
    } catch (err: unknown) {
      // losing the account costs a clarification, and throwing here would cost the answer
      this.logger.warn(`could not read the account for thread ${threadId}: ${(err as Error).message}`);
      return null;
    }
  }

  async madeBy(
    owner: { tenantId: string; userId: string },
    turn: { correlationId: string | null; messageId: string | null },
  ): Promise<boolean | null> {
    try {
      const pool = await this.pool.connect();
      const r = await pool
        .request()
        .input('tenantId', sql.NVarChar(50), writingTenant(owner.tenantId))
        .input('userId', sql.NVarChar(100), owner.userId)
        .input('correlationId', sql.NVarChar(64), turn.correlationId)
        .input('messageId', sql.UniqueIdentifier, turn.messageId)
        .query<{ found: number }>(
          `SELECT TOP 1 1 AS found
             FROM [dbo].[${NUDGE_APP_TABLES.interactionLog}]
            WHERE TenantId = @tenantId AND UserId = @userId
              AND (@correlationId IS NULL OR CorrelationId = @correlationId)
              AND (@messageId IS NULL OR MessageId = @messageId)`,
        );
      return r.recordset.length > 0;
    } catch (err: unknown) {
      // a rating lost to a failed read costs more than one let through unchecked, and the row still names who gave it
      this.logger.warn(`could not check whose turn feedback was given on: ${(err as Error).message}`);
      return null;
    }
  }

  record(event: TraceEvent): void {
    const row = buildInteractionRow(event, writingTenant(this.pool.tenantId));
    void this.insert(row).catch((err: unknown) => {
      this.failures += 1;
      // the first few are logged in full, or a database that is down fills the log with the same line for every question
      if (this.failures <= 3) {
        this.logger.warn(`could not write interaction ${row.correlationId}: ${(err as Error).message}`);
      } else if (this.failures % 50 === 0) {
        this.logger.warn(`interaction log still failing (${this.failures} dropped)`);
      }
    });
  }

  get droppedCount(): number {
    return this.failures;
  }

  private async insert(row: InteractionRow): Promise<void> {
    const pool = await this.pool.connect();
    await pool
      .request()
      .input('correlationId', sql.NVarChar(64), row.correlationId)
      .input('tenantId', sql.NVarChar(50), row.tenantId)
      .input('userId', sql.NVarChar(100), row.userId)
      .input('threadId', sql.UniqueIdentifier, row.threadId)
      .input('messageId', sql.UniqueIdentifier, row.messageId)
      .input('channel', sql.NVarChar(20), row.channel)
      .input('question', sql.NVarChar(sql.MAX), row.question)
      .input('intent', sql.NVarChar(60), row.intent)
      .input('tool', sql.NVarChar(100), row.tool)
      .input('custId', sql.Int, row.custId)
      .input('customerName', sql.NVarChar(200), row.customerName)
      .input('outcome', sql.NVarChar(40), row.outcome)
      .input('totalMs', sql.Int, row.totalMs)
      .input('spans', sql.NVarChar(sql.MAX), row.spans)
      .input('llmCalls', sql.NVarChar(sql.MAX), row.llmCalls)
      .input('traceId', sql.NVarChar(100), row.traceId)
      .input('asOf', sql.NVarChar(50), row.asOf)
      .input('errorMessage', sql.NVarChar(sql.MAX), row.errorMessage)
      .query(
        `INSERT INTO [dbo].[${NUDGE_APP_TABLES.interactionLog}]
           (CorrelationId, TenantId, UserId, ThreadId, MessageId, Channel, Question,
            Intent, ToolName, CustId, CustomerName, Outcome, TotalMs, Spans, LlmCalls,
            TraceId, AsOf, ErrorMessage)
         VALUES
           (@correlationId, @tenantId, @userId, @threadId, @messageId, @channel, @question,
            @intent, @tool, @custId, @customerName, @outcome, @totalMs, @spans, @llmCalls,
            @traceId, @asOf, @errorMessage)`,
      );
  }
}
