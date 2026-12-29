import { ConflictException } from '@nestjs/common';
import { assertEditable } from './thread.repository';
import type { SavedTurn } from './thread.repository';
import sql from 'mssql';
import { randomUUID } from 'node:crypto';
import type { GeneratedAnswer, MessageOutcome, Thread, ThreadMessage, ThreadSummary } from '@nudge/shared';
import { NUDGE_APP_TABLES } from '../data/app-table-names';
import type { AppSqlPool } from '../data/app-sql-pool';
import { STATE_PART } from './saved-state';
import { titleFrom } from './thread.repository';
import type { ThreadChannel, ThreadOwner, ThreadRepository } from './thread.repository';
import type { ThreadSearchResult } from '@nudge/shared';
import { searchExcerpt } from './thread-search';

export class SqlServerThreadRepository implements ThreadRepository {
  constructor(private readonly pool: AppSqlPool) {}

  private connect(): Promise<sql.ConnectionPool> {
    return this.pool.connect();
  }

  private verified = false;

  // a rename applied in the database but not in app-table-names.ts fails here, before a rep's first question
  async verify(): Promise<void> {
    if (this.verified) return;
    const pool = await this.connect();
    const missing: string[] = [];
    for (const name of Object.values(NUDGE_APP_TABLES)) {
      const r = await pool
        .request()
        .input('name', sql.NVarChar(128), name)
        .query<{ n: number }>(`SELECT COUNT(*) AS n FROM sys.tables WHERE name = @name AND SCHEMA_NAME(schema_id) = 'dbo'`);
      if (r.recordset[0].n === 0) missing.push(name);
    }
    if (missing.length > 0) {
      throw new Error(
        `Nudge application tables not found: ${missing.join(', ')}. ` +
          `Run packages/api/sql/001_create_nudge_app_tables.sql, or update app-table-names.ts if they were renamed.`,
      );
    }
    const columns = await pool.request().query<{ n: number }>(`SELECT COUNT(*) AS n FROM sys.columns
      WHERE object_id = OBJECT_ID(N'dbo.${NUDGE_APP_TABLES.messages}') AND name IN (N'SupersededBy', N'SupersededAt')`);
    if (columns.recordset[0].n !== 2)
      throw new Error(
        `${NUDGE_APP_TABLES.messages} has no SupersededBy and SupersededAt columns, so typed questions and conversation reads fail. ` +
          `Run packages/api/sql/006_typed_turn_revisions.sql.`,
      );
    this.verified = true;
  }

  async beforeState(threadId: string, messageId: string, owner: ThreadOwner): Promise<string | null> {
    const r = await (
      await this.connect()
    )
      .request()
      .input('threadId', sql.UniqueIdentifier, threadId)
      .input('messageId', sql.UniqueIdentifier, messageId)
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId).query<{ Payload: string }>(`SELECT p.Payload FROM ${T.parts} p
        JOIN ${T.messages} m ON m.MessageId = p.MessageId JOIN ${T.threads} t ON t.ThreadId = m.ThreadId
        WHERE m.ThreadId = @threadId AND m.MessageId = @messageId AND m.SupersededBy IS NULL
        AND t.UserId = @userId AND t.TenantId = @tenantId AND p.PartType = N'before-state'`);
    return r.recordset[0]?.Payload ?? null;
  }

  async locate(messageId: string, owner: ThreadOwner): Promise<{ threadId: string; superseded: boolean } | null> {
    const r = await (
      await this.connect()
    )
      .request()
      .input('messageId', sql.UniqueIdentifier, messageId)
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId).query<{
      ThreadId: string;
      SupersededBy: string | null;
    }>(`SELECT m.ThreadId, m.SupersededBy FROM ${T.messages} m
        JOIN ${T.threads} t ON t.ThreadId = m.ThreadId WHERE m.MessageId = @messageId AND t.UserId = @userId AND t.TenantId = @tenantId`);
    const row = r.recordset[0];
    return row ? { threadId: row.ThreadId, superseded: row.SupersededBy != null } : null;
  }

  async commitTurn(threadId: string, owner: ThreadOwner, turn: SavedTurn): Promise<void> {
    const tx = new sql.Transaction(await this.connect());
    await tx.begin();
    try {
      const head = await new sql.Request(tx)
        .input('threadId', sql.UniqueIdentifier, threadId)
        .input('userId', sql.NVarChar(100), owner.userId)
        .input('tenantId', sql.NVarChar(50), owner.tenantId).query(`SELECT ThreadId FROM ${T.threads} WITH (UPDLOCK, HOLDLOCK)
          WHERE ThreadId = @threadId AND UserId = @userId AND TenantId = @tenantId`);
      if (!head.recordset.length) throw new ConflictException('Conversation not found.');
      const rows = await new sql.Request(tx).input('threadId', sql.UniqueIdentifier, threadId)
        .query<MessageRow>(`SELECT MessageId, Role, Channel, WrittenText, Outcome, DataAsOf, CreatedAt, NULL AS AnswerJson
          FROM ${T.messages} WHERE ThreadId = @threadId AND SupersededBy IS NULL ORDER BY Seq`);
      const active = rows.recordset.map(toThreadMessage);
      if (turn.replaceUserId && !active.some((m) => m.id === turn.user.id)) {
        assertEditable(active, turn.replaceUserId);
        const start = active.findIndex((m) => m.id === turn.replaceUserId);
        await new sql.Request(tx)
          .input('threadId', sql.UniqueIdentifier, threadId)
          .input('oldId', sql.UniqueIdentifier, turn.replaceUserId)
          .input('newId', sql.UniqueIdentifier, turn.user.id)
          .query(`UPDATE ${T.messages} SET SupersededBy = @newId, SupersededAt = SYSUTCDATETIME()
            WHERE ThreadId = @threadId AND SupersededBy IS NULL
            AND Seq >= (SELECT Seq FROM ${T.messages} WHERE MessageId = @oldId)`);
        if (start === 0)
          await new sql.Request(tx)
            .input('threadId', sql.UniqueIdentifier, threadId)
            .input('title', sql.NVarChar(400), titleFrom(turn.user.text))
            .query(`UPDATE ${T.threads} SET Title = @title WHERE ThreadId = @threadId`);
      }
      for (const m of [turn.user, turn.assistant]) {
        await new sql.Request(tx)
          .input('threadId', sql.UniqueIdentifier, threadId)
          .input('id', sql.UniqueIdentifier, m.id)
          .input('role', sql.NVarChar(20), roleToDb(m.role))
          .input('channel', sql.NVarChar(20), m.via ?? 'text')
          .input('text', sql.NVarChar(sql.MAX), m.text)
          .input('outcome', sql.NVarChar(40), m.outcome)
          .input('asOf', sql.NVarChar(50), m.dataAsOf)
          .input('at', sql.DateTime2, new Date(m.at)).query(`
            IF EXISTS (SELECT 1 FROM ${T.messages} WHERE MessageId = @id AND ThreadId = @threadId)
              UPDATE ${T.messages} SET WrittenText = @text, Outcome = @outcome, DataAsOf = @asOf WHERE MessageId = @id;
            ELSE BEGIN
              UPDATE ${T.threads} SET MessageCount = MessageCount + 1, LastMessageAt = SYSUTCDATETIME() WHERE ThreadId = @threadId;
              INSERT INTO ${T.messages} (MessageId, ThreadId, Seq, Role, Channel, WrittenText, Outcome, DataAsOf, CreatedAt)
                SELECT @id, @threadId, MessageCount, @role, @channel, @text, @outcome, @asOf, @at
                FROM ${T.threads} WHERE ThreadId = @threadId;
            END`);
        await new sql.Request(tx)
          .input('id', sql.UniqueIdentifier, m.id)
          .query(`DELETE FROM ${T.parts} WHERE MessageId = @id AND PartType = N'answer'`);
        if (m.answer)
          await new sql.Request(tx)
            .input('id', sql.UniqueIdentifier, m.id)
            .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(m.answer))
            .query(`INSERT INTO ${T.parts} (MessageId, PartIndex, PartType, Payload) VALUES (@id, 0, N'answer', @payload)`);
      }
      // only the latest typed question can be edited, so the thread keeps one checkpoint and one state
      await new sql.Request(tx)
        .input('threadId', sql.UniqueIdentifier, threadId)
        .input('userId', sql.UniqueIdentifier, turn.user.id)
        .input('answerId', sql.UniqueIdentifier, turn.assistant.id)
        .input('before', sql.NVarChar(sql.MAX), turn.beforeState)
        .input('after', sql.NVarChar(sql.MAX), turn.afterState)
        .query(`DELETE p FROM ${T.parts} p JOIN ${T.messages} m ON m.MessageId = p.MessageId
          WHERE m.ThreadId = @threadId AND p.PartType IN (N'state', N'before-state');
          INSERT INTO ${T.parts} (MessageId, PartIndex, PartType, Payload) VALUES (@userId, 2, N'before-state', @before), (@answerId, 1, N'state', @after);`);
      await tx.commit();
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }

  async saveLiveTranscript(threadId: string, messageId: string, owner: ThreadOwner, transcript: string): Promise<boolean> {
    const updated = await (
      await this.connect()
    )
      .request()
      .input('threadId', sql.UniqueIdentifier, threadId)
      .input('messageId', sql.UniqueIdentifier, messageId)
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .input('transcript', sql.NVarChar(sql.MAX), transcript).query(`UPDATE p
        SET Payload = CASE WHEN LEN(JSON_VALUE(p.Payload, '$.liveTranscript')) < LEN(@transcript)
          THEN JSON_MODIFY(p.Payload, '$.liveTranscript', @transcript) ELSE p.Payload END
        FROM ${T.parts} p JOIN ${T.messages} m ON p.MessageId = m.MessageId JOIN ${T.threads} t ON m.ThreadId = t.ThreadId
        WHERE m.MessageId = @messageId AND m.ThreadId = @threadId AND m.Role = N'nudge' AND m.Channel = N'voice'
          AND m.SupersededBy IS NULL AND p.PartType = N'answer' AND JSON_VALUE(p.Payload, '$.liveTranscript') IS NOT NULL
          AND t.UserId = @userId AND t.TenantId = @tenantId`);
    return (updated.rowsAffected[0] ?? 0) > 0;
  }

  async ensure(
    owner: ThreadOwner,
    sessionId: string,
    threadId: string | undefined,
    firstText: string,
    channel: ThreadChannel = 'text',
  ): Promise<Thread> {
    const pool = await this.connect();
    const { userId, tenantId } = owner;

    if (threadId) {
      // scoped by owner, so quoting someone else's thread id, or one's own at another distributor, starts a new thread instead
      const existing = await pool
        .request()
        .input('threadId', sql.UniqueIdentifier, threadId)
        .input('userId', sql.NVarChar(100), userId)
        .input('tenantId', sql.NVarChar(50), tenantId)
        .query<ThreadRow>(
          `SELECT ThreadId, UserId, SessionId, Title, StartedAt
             FROM ${T.threads}
            WHERE ThreadId = @threadId AND UserId = @userId AND TenantId = @tenantId`,
        );
      if (existing.recordset.length > 0) return this.hydrate(existing.recordset[0]);
    }

    // always a fresh id, reusing a submitted one would let a caller collide with another user's thread by quoting it
    const id = randomUUID();
    const title = titleFrom(firstText);
    await pool
      .request()
      .input('threadId', sql.UniqueIdentifier, id)
      // the distributor the session is signed in to, not the one the process was started for, since a rep can switch between several
      .input('tenantId', sql.NVarChar(50), tenantId)
      .input('userId', sql.NVarChar(100), userId)
      .input('sessionId', sql.NVarChar(100), sessionId)
      .input('title', sql.NVarChar(400), title)
      .input('channel', sql.NVarChar(20), channel)
      .query(
        `INSERT INTO ${T.threads} (ThreadId, TenantId, UserId, SessionId, Title, Channel)
         VALUES (@threadId, @tenantId, @userId, @sessionId, @title, @channel)`,
      );

    return {
      id,
      userId,
      sessionId,
      title,
      createdAt: new Date().toISOString(),
      messages: [],
    };
  }

  async append(threadId: string, m: ThreadMessage): Promise<void> {
    const pool = await this.connect();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      // the sequence comes off the thread's counter, two appends at once read the same MAX and one loses the constraint
      const seqResult = await new sql.Request(tx).input('threadId', sql.UniqueIdentifier, threadId).query<{ Seq: number }>(
        `UPDATE ${T.threads}
              SET MessageCount = MessageCount + 1,
                  LastMessageAt = SYSUTCDATETIME()
            OUTPUT inserted.MessageCount AS Seq
            WHERE ThreadId = @threadId`,
      );
      if (seqResult.recordset.length === 0) {
        throw new Error(`Thread ${threadId} not found`);
      }
      const seq = seqResult.recordset[0].Seq;

      await new sql.Request(tx)
        .input('messageId', sql.UniqueIdentifier, m.id)
        .input('threadId', sql.UniqueIdentifier, threadId)
        .input('seq', sql.Int, seq)
        .input('role', sql.NVarChar(20), roleToDb(m.role))
        .input('writtenText', sql.NVarChar(sql.MAX), m.text)
        .input('outcome', sql.NVarChar(40), m.outcome)
        .input('dataAsOf', sql.NVarChar(50), m.dataAsOf)
        .input('createdAt', sql.DateTime2, new Date(m.at))
        .input('channel', sql.NVarChar(20), m.via ?? 'text')
        .query(
          `INSERT INTO ${T.messages}
             (MessageId, ThreadId, Seq, Role, Channel, WrittenText, Outcome, DataAsOf, CreatedAt)
           VALUES
             (@messageId, @threadId, @seq, @role, @channel, @writtenText, @outcome, @dataAsOf, @createdAt)`,
        );

      // stored as a part, since a new part type needs no migration of a table on their server
      if (m.unspoken) {
        await new sql.Request(tx)
          .input('messageId', sql.UniqueIdentifier, m.id)
          .query(`INSERT INTO ${T.parts} (MessageId, PartIndex, PartType, Payload) VALUES (@messageId, 2, N'${UNSPOKEN_PART}', NULL)`);
      }

      if (m.answer) {
        await new sql.Request(tx)
          .input('messageId', sql.UniqueIdentifier, m.id)
          .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(m.answer))
          .query(
            `INSERT INTO ${T.parts} (MessageId, PartIndex, PartType, Payload)
             VALUES (@messageId, 0, N'answer', @payload)`,
          );
      }

      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  }

  // one state per thread, so the one before is deleted in the same transaction and a thread's rows never grow with its turns
  async saveState(threadId: string, messageId: string, payload: string): Promise<void> {
    const pool = await this.connect();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx)
        .input('threadId', sql.UniqueIdentifier, threadId)
        .input('partType', sql.NVarChar(30), STATE_PART)
        .query(
          `DELETE p
             FROM ${T.parts} AS p
             JOIN ${T.messages} AS m ON m.MessageId = p.MessageId
            WHERE m.ThreadId = @threadId AND p.PartType = @partType`,
        );
      await new sql.Request(tx)
        .input('messageId', sql.UniqueIdentifier, messageId)
        .input('partType', sql.NVarChar(30), STATE_PART)
        .input('payload', sql.NVarChar(sql.MAX), payload)
        .query(
          `INSERT INTO ${T.parts} (MessageId, PartIndex, PartType, Payload)
           VALUES (@messageId, 1, @partType, @payload)`,
        );
      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  }

  async latestState(threadId: string, owner: ThreadOwner): Promise<string | null> {
    const pool = await this.connect();
    const r = await pool
      .request()
      .input('threadId', sql.UniqueIdentifier, threadId)
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .input('partType', sql.NVarChar(30), STATE_PART)
      .query<{ Payload: string | null }>(
        `SELECT TOP 1 p.Payload
           FROM ${T.parts} AS p
           JOIN ${T.messages} AS m ON m.MessageId = p.MessageId
           JOIN ${T.threads} AS t ON t.ThreadId = m.ThreadId
          WHERE m.ThreadId = @threadId AND t.UserId = @userId AND t.TenantId = @tenantId AND p.PartType = @partType
          ORDER BY m.Seq DESC`,
      );
    return r.recordset[0]?.Payload ?? null;
  }

  async owns(threadId: string, owner: ThreadOwner): Promise<boolean> {
    // the id comes from the browser, and one that is no uniqueidentifier would fail the parameter before the query ran
    if (!GUID.test(threadId)) return false;
    const pool = await this.connect();
    const r = await pool
      .request()
      .input('threadId', sql.UniqueIdentifier, threadId)
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .query<{ Found: number }>(
        `SELECT TOP 1 1 AS Found FROM ${T.threads} WHERE ThreadId = @threadId AND UserId = @userId AND TenantId = @tenantId`,
      );
    return r.recordset.length > 0;
  }

  async listForUser(owner: ThreadOwner): Promise<ThreadSummary[]> {
    const pool = await this.connect();
    const r = await pool
      .request()
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .query<SummaryRow>(
        `SELECT t.ThreadId, t.Title, t.StartedAt,
          (SELECT COUNT(*) FROM ${T.messages} m WHERE m.ThreadId = t.ThreadId AND m.SupersededBy IS NULL) AS MessageCount
           FROM ${T.threads} t
          WHERE UserId = @userId AND TenantId = @tenantId
          ORDER BY COALESCE(LastMessageAt, StartedAt) DESC`,
      );
    return r.recordset.map(toThreadSummary);
  }

  async countElsewhere(owner: ThreadOwner): Promise<{ tenantId: string; conversations: number }[]> {
    const pool = await this.connect();
    const r = await pool
      .request()
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .query<{ TenantId: string; Conversations: number }>(
        `SELECT TenantId, COUNT(*) AS Conversations
           FROM ${T.threads}
          WHERE UserId = @userId AND TenantId <> @tenantId
          GROUP BY TenantId
          ORDER BY TenantId`,
      );
    return r.recordset.map((row) => ({ tenantId: String(row.TenantId).trim(), conversations: Number(row.Conversations) }));
  }

  async search(owner: ThreadOwner, terms: readonly string[], offset: number, limit: number): Promise<ThreadSearchResult[]> {
    if (!terms.length) return [];
    const pool = await this.connect();
    const request = pool
      .request()
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .input('offset', sql.Int, offset)
      .input('limit', sql.Int, limit);
    terms.forEach((term, i) => request.input(`term${i}`, sql.NVarChar(200), term));
    const anyMessage = terms.map((_, i) => `CHARINDEX(@term${i}, LOWER(COALESCE(m.WrittenText, N''))) > 0`).join(' OR ');
    const matches = terms
      .map(
        (_, i) => `(CHARINDEX(@term${i}, LOWER(COALESCE(t.Title, N''))) > 0 OR EXISTS (
      SELECT 1 FROM ${T.messages} m WHERE m.ThreadId = t.ThreadId AND m.SupersededBy IS NULL AND CHARINDEX(@term${i}, LOWER(COALESCE(m.WrittenText, N''))) > 0
    ))`,
      )
      .join(' AND ');
    const r = await request.query<SummaryRow & { MatchText: string }>(`
      SELECT t.ThreadId, COALESCE(t.Title, N'Conversation') AS Title, t.StartedAt, (SELECT COUNT(*) FROM ${T.messages} m WHERE m.ThreadId = t.ThreadId AND m.SupersededBy IS NULL) AS MessageCount,
        COALESCE((SELECT TOP 1 m.WrittenText FROM ${T.messages} m
          WHERE m.ThreadId = t.ThreadId AND m.SupersededBy IS NULL AND (${anyMessage}) ORDER BY m.Seq), t.Title, N'') AS MatchText
      FROM ${T.threads} t WHERE t.UserId = @userId AND t.TenantId = @tenantId AND ${matches}
      ORDER BY COALESCE(t.LastMessageAt, t.StartedAt) DESC, t.ThreadId OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY
    `);
    return r.recordset.map((row) => ({ ...toThreadSummary(row), excerpt: searchExcerpt(row.MatchText, terms) }));
  }

  async get(threadId: string, owner: ThreadOwner, includeSuperseded = false): Promise<Thread | null> {
    const pool = await this.connect();
    const head = await pool
      .request()
      .input('threadId', sql.UniqueIdentifier, threadId)
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .query<ThreadRow>(
        `SELECT ThreadId, UserId, SessionId, Title, StartedAt
           FROM ${T.threads}
          WHERE ThreadId = @threadId AND UserId = @userId AND TenantId = @tenantId`,
      );
    if (head.recordset.length === 0) return null;

    const rows = await pool
      .request()
      .input('threadId', sql.UniqueIdentifier, threadId)
      .input('includeSuperseded', sql.Bit, includeSuperseded)
      .query<MessageRow>(
        `SELECT m.MessageId, m.Role, m.Channel, m.WrittenText, m.Outcome, m.DataAsOf, m.CreatedAt, m.SupersededBy, m.SupersededAt,
                p.Payload AS AnswerJson, u.PartId AS UnspokenPart
           FROM ${T.messages} AS m
           LEFT JOIN ${T.parts} AS p
             ON p.MessageId = m.MessageId AND p.PartType = N'answer'
           LEFT JOIN ${T.parts} AS u
             ON u.MessageId = m.MessageId AND u.PartType = N'${UNSPOKEN_PART}'
          WHERE m.ThreadId = @threadId AND (@includeSuperseded = 1 OR m.SupersededBy IS NULL)
          ORDER BY m.Seq`,
      );

    return this.hydrate(head.recordset[0], rows.recordset.map(toThreadMessage));
  }

  async getMessage(threadId: string, messageId: string, owner: ThreadOwner): Promise<ThreadMessage | null> {
    const r = await (
      await this.connect()
    )
      .request()
      .input('threadId', sql.UniqueIdentifier, threadId)
      .input('messageId', sql.UniqueIdentifier, messageId)
      .input('userId', sql.NVarChar(100), owner.userId)
      .input('tenantId', sql.NVarChar(50), owner.tenantId)
      .query<MessageRow>(`SELECT m.MessageId, m.Role, m.WrittenText, m.Outcome, m.DataAsOf, m.CreatedAt, p.Payload AS AnswerJson
        FROM ${T.messages} m JOIN ${T.threads} t ON t.ThreadId = m.ThreadId
        LEFT JOIN ${T.parts} p ON p.MessageId = m.MessageId AND p.PartType = N'answer'
        WHERE m.ThreadId = @threadId AND m.MessageId = @messageId AND m.SupersededBy IS NULL AND t.UserId = @userId AND t.TenantId = @tenantId`);
    return r.recordset[0] ? toThreadMessage(r.recordset[0]) : null;
  }

  private hydrate(row: ThreadRow, messages: ThreadMessage[] = []): Thread {
    return {
      id: row.ThreadId,
      userId: row.UserId,
      sessionId: row.SessionId ?? '',
      title: row.Title,
      createdAt: toIso(row.StartedAt),
      messages,
    };
  }
}

const T = {
  threads: `[dbo].[${NUDGE_APP_TABLES.threads}]`,
  messages: `[dbo].[${NUDGE_APP_TABLES.messages}]`,
  parts: `[dbo].[${NUDGE_APP_TABLES.messageParts}]`,
};

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ThreadRow {
  ThreadId: string;
  UserId: string;
  SessionId: string | null;
  Title: string;
  StartedAt: Date | string;
}

interface SummaryRow {
  ThreadId: string;
  Title: string;
  StartedAt: Date | string;
  MessageCount: number;
}

interface MessageRow {
  MessageId: string;
  Role: string;
  Channel?: string | null;
  WrittenText: string | null;
  Outcome: string | null;
  DataAsOf: string | null;
  CreatedAt: Date | string;
  AnswerJson: string | null;
  UnspokenPart?: number | string | null;
  SupersededBy?: string | null;
  SupersededAt?: Date | string | null;
}

const UNSPOKEN_PART = 'unspoken';

// the contract says user and assistant, the table says rep and nudge, and the table wins because it gets read directly
export function roleToDb(role: 'user' | 'assistant'): string {
  return role === 'user' ? 'rep' : 'nudge';
}

export function roleFromDb(role: string): 'user' | 'assistant' {
  return role === 'rep' ? 'user' : 'assistant';
}

export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function toThreadSummary(row: SummaryRow): ThreadSummary {
  return {
    id: row.ThreadId,
    title: row.Title,
    createdAt: toIso(row.StartedAt),
    messageCount: row.MessageCount,
  };
}

// a uniqueidentifier comes back in capitals and every id the API makes is lower case, so ids compared in code are read in lower case
export function toThreadMessage(row: MessageRow): ThreadMessage {
  return {
    id: row.MessageId.toLowerCase(),
    role: roleFromDb(row.Role),
    text: row.WrittenText ?? '',
    answer: parseAnswer(row.AnswerJson),
    outcome: (row.Outcome as MessageOutcome | null) ?? null,
    dataAsOf: row.DataAsOf,
    at: toIso(row.CreatedAt),
    ...(row.SupersededBy
      ? { supersededBy: row.SupersededBy.toLowerCase(), supersededAt: row.SupersededAt ? toIso(row.SupersededAt) : undefined }
      : {}),
    ...(row.Channel === 'voice' ? { via: 'voice' as const } : {}),
    ...(row.UnspokenPart != null ? { unspoken: true as const } : {}),
  };
}

function parseAnswer(json: string | null): GeneratedAnswer | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as GeneratedAnswer;
  } catch {
    return null;
  }
}
