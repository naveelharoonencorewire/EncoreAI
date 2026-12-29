import { Injectable, Logger } from '@nestjs/common';
import sql from 'mssql';
import { qualified } from '../data/app-table-names';
import type { AppSqlPool } from '../data/app-sql-pool';

export const VOICE_SESSION_WRITER = Symbol('VOICE_SESSION_WRITER');

export interface VoiceSessionRow {
  tenantId: string;
  userId: string;
  providerSessionId: string;
  // the conversation the session's lines were saved to, null when the rep never spoke
  threadId?: string | null;
  voice: string | null;
  language: string | null;
  startedAt: Date;
  endedAt: Date;
  durationMs: number;
  turnCount: number;
  toolCallCount: number;
  figuresChecked: number;
  figuresUnsupported: number;
  endReason: string;
}

export interface VoiceSessionWriter {
  record(row: VoiceSessionRow): void;
}

@Injectable()
export class NoopVoiceSessionWriter implements VoiceSessionWriter {
  record(): void {
    // nothing to write to
  }
}

@Injectable()
export class SqlVoiceSessionWriter implements VoiceSessionWriter {
  private readonly logger = new Logger('voice-session');
  private failures = 0;

  constructor(private readonly pool: AppSqlPool) {}

  // fire and forget: a rep must never lose a conversation to the audit trail
  record(row: VoiceSessionRow): void {
    void this.insert(row).catch((err: unknown) => {
      this.failures += 1;
      if (this.failures <= 3) {
        this.logger.warn(`could not write voice session ${row.providerSessionId}: ${(err as Error).message}`);
      } else if (this.failures % 50 === 0) {
        this.logger.warn(`voice session log still failing (${this.failures} dropped)`);
      }
    });
  }

  private async insert(row: VoiceSessionRow): Promise<void> {
    const pool = await this.pool.connect();
    await pool
      .request()
      .input('tenantId', sql.NVarChar(50), row.tenantId)
      .input('userId', sql.NVarChar(100), row.userId)
      .input('providerSessionId', sql.NVarChar(200), row.providerSessionId)
      .input('threadId', sql.UniqueIdentifier, row.threadId ?? null)
      .input('voice', sql.NVarChar(40), row.voice)
      .input('language', sql.NVarChar(10), row.language)
      .input('startedAt', sql.DateTime2, row.startedAt)
      .input('endedAt', sql.DateTime2, row.endedAt)
      .input('durationMs', sql.Int, row.durationMs)
      .input('turnCount', sql.Int, row.turnCount)
      .input('toolCallCount', sql.Int, row.toolCallCount)
      .input('figuresChecked', sql.Int, row.figuresChecked)
      .input('figuresUnsupported', sql.Int, row.figuresUnsupported)
      .input('endReason', sql.NVarChar(60), row.endReason)
      .query(
        `INSERT INTO ${qualified('voiceSessions')}
           (TenantId, UserId, ThreadId, ProviderSessionId, Voice, Language, StartedAt, EndedAt, DurationMs,
            TurnCount, ToolCallCount, FiguresChecked, FiguresUnsupported, EndReason)
         VALUES
           (@tenantId, @userId, @threadId, @providerSessionId, @voice, @language, @startedAt, @endedAt, @durationMs,
            @turnCount, @toolCallCount, @figuresChecked, @figuresUnsupported, @endReason)`,
      );
  }
}
