import { ConflictException } from '@nestjs/common';
import { assertEditable } from './thread.repository';
import type { SavedTurn } from './thread.repository';
import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { GeneratedAnswer, MessageOutcome, Thread, ThreadMessage, ThreadSummary } from '@nudge/shared';
import { titleFrom } from './thread.repository';
import type { ThreadOwner, ThreadRepository } from './thread.repository';
import type { ThreadSearchResult } from '@nudge/shared';
import { searchExcerpt } from './thread-search';

interface ThreadRow {
  id: string;
  userId: string;
  sessionId: string;
  title: string;
  createdAt: string;
}
interface MessageRow {
  id: string;
  threadId: string;
  role: string;
  text: string;
  answerJson: string | null;
  outcome: string | null;
  dataAsOf: string | null;
  at: string;
  channel: string | null;
  unspoken: number | null;
  supersededBy: string | null;
  supersededAt: string | null;
}

export class SqliteThreadRepository implements ThreadRepository {
  private readonly db: Database.Database;

  constructor(file: string) {
    this.db = new Database(file);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        tenantId TEXT NOT NULL DEFAULT '',
        userId TEXT NOT NULL,
        sessionId TEXT NOT NULL,
        title TEXT NOT NULL,
        createdAt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_threads_user ON threads(userId, createdAt DESC);
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        threadId TEXT NOT NULL REFERENCES threads(id),
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        answerJson TEXT,
        outcome TEXT,
        dataAsOf TEXT,
        at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(threadId, at);
      CREATE TABLE IF NOT EXISTS thread_state (
        threadId TEXT PRIMARY KEY REFERENCES threads(id),
        messageId TEXT NOT NULL,
        payload TEXT NOT NULL,
        at TEXT NOT NULL
      );
    `);
    this.migrate();
    this.db.exec('CREATE TABLE IF NOT EXISTS turn_checkpoints (messageId TEXT PRIMARY KEY, payload TEXT NOT NULL)');
  }

  // older dev databases predate userId
  private migrate(): void {
    const cols = this.db.prepare('PRAGMA table_info(threads)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'userId')) {
      this.db.exec("ALTER TABLE threads ADD COLUMN userId TEXT NOT NULL DEFAULT ''");
      this.db.exec('CREATE INDEX IF NOT EXISTS idx_threads_user ON threads(userId, createdAt DESC)');
    }
    if (!cols.some((c) => c.name === 'tenantId')) {
      this.db.exec("ALTER TABLE threads ADD COLUMN tenantId TEXT NOT NULL DEFAULT ''");
    }
    const messageCols = this.db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
    for (const name of ['supersededBy', 'supersededAt']) {
      if (!messageCols.some((c) => c.name === name)) this.db.exec(`ALTER TABLE messages ADD COLUMN ${name} TEXT`);
    }
    if (!messageCols.some((c) => c.name === 'channel')) {
      this.db.exec('ALTER TABLE messages ADD COLUMN channel TEXT');
    }
    if (!messageCols.some((c) => c.name === 'unspoken')) {
      this.db.exec('ALTER TABLE messages ADD COLUMN unspoken INTEGER');
    }
  }

  async beforeState(threadId: string, messageId: string, owner: ThreadOwner): Promise<string | null> {
    const row = this.db
      .prepare(
        `SELECT c.payload FROM turn_checkpoints c JOIN messages m ON m.id = c.messageId
      JOIN threads t ON t.id = m.threadId WHERE t.id = ? AND m.id = ? AND t.userId = ? AND t.tenantId = ? AND m.supersededBy IS NULL`,
      )
      .get(threadId, messageId, owner.userId, owner.tenantId) as { payload: string } | undefined;
    return row?.payload ?? null;
  }

  async locate(messageId: string, owner: ThreadOwner): Promise<{ threadId: string; superseded: boolean } | null> {
    const row = this.db
      .prepare(
        'SELECT m.threadId, m.supersededBy FROM messages m JOIN threads t ON t.id = m.threadId WHERE m.id = ? AND t.userId = ? AND t.tenantId = ?',
      )
      .get(messageId, owner.userId, owner.tenantId) as { threadId: string; supersededBy: string | null } | undefined;
    return row ? { threadId: row.threadId, superseded: row.supersededBy !== null } : null;
  }

  async commitTurn(threadId: string, owner: ThreadOwner, turn: SavedTurn): Promise<void> {
    this.db.transaction(() => {
      const row = this.db
        .prepare('SELECT * FROM threads WHERE id = ? AND userId = ? AND tenantId = ?')
        .get(threadId, owner.userId, owner.tenantId) as ThreadRow | undefined;
      if (!row) throw new ConflictException('Conversation not found.');
      const active = this.hydrate(row).messages;
      if (turn.replaceUserId && !active.some((m) => m.id === turn.user.id)) {
        assertEditable(active, turn.replaceUserId);
        const start = active.findIndex((m) => m.id === turn.replaceUserId);
        for (const m of active.slice(start))
          this.db.prepare('UPDATE messages SET supersededBy = ?, supersededAt = ? WHERE id = ?').run(turn.user.id, turn.user.at, m.id);
        if (start === 0) this.db.prepare('UPDATE threads SET title = ? WHERE id = ?').run(titleFrom(turn.user.text), threadId);
      }
      for (const m of [turn.user, turn.assistant])
        this.db
          .prepare(
            `INSERT INTO messages
        (id, threadId, role, text, answerJson, outcome, dataAsOf, at, channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET text = excluded.text, answerJson = excluded.answerJson, outcome = excluded.outcome, dataAsOf = excluded.dataAsOf`,
          )
          .run(m.id, threadId, m.role, m.text, m.answer ? JSON.stringify(m.answer) : null, m.outcome, m.dataAsOf, m.at, m.via ?? 'text');
      this.db.prepare('DELETE FROM turn_checkpoints WHERE messageId IN (SELECT id FROM messages WHERE threadId = ?)').run(threadId);
      this.db.prepare('INSERT OR REPLACE INTO turn_checkpoints (messageId, payload) VALUES (?, ?)').run(turn.user.id, turn.beforeState);
      this.db
        .prepare(
          `INSERT INTO thread_state (threadId, messageId, payload, at) VALUES (?, ?, ?, ?)
        ON CONFLICT(threadId) DO UPDATE SET messageId = excluded.messageId, payload = excluded.payload, at = excluded.at`,
        )
        .run(threadId, turn.assistant.id, turn.afterState, turn.assistant.at);
    })();
  }

  async saveLiveTranscript(threadId: string, messageId: string, owner: ThreadOwner, transcript: string): Promise<boolean> {
    const updated = this.db
      .prepare(
        `UPDATE messages
      SET answerJson = CASE WHEN length(json_extract(answerJson, '$.liveTranscript')) < length(@transcript)
        THEN json_set(answerJson, '$.liveTranscript', @transcript) ELSE answerJson END
      WHERE id = @messageId AND threadId = @threadId AND role = 'assistant' AND channel = 'voice' AND supersededBy IS NULL
        AND json_type(answerJson, '$.liveTranscript') = 'text'
        AND EXISTS (SELECT 1 FROM threads WHERE id = @threadId AND userId = @userId AND tenantId = @tenantId)`,
      )
      .run({ threadId, messageId, ...owner, transcript });
    return updated.changes > 0;
  }

  async ensure(owner: ThreadOwner, sessionId: string, threadId: string | undefined, firstText: string): Promise<Thread> {
    if (threadId) {
      // scoped by owner, so someone else's thread id starts a new thread and never appends to theirs
      const existing = this.db
        .prepare('SELECT id, userId, sessionId, title, createdAt FROM threads WHERE id = ? AND userId = ? AND tenantId = ?')
        .get(threadId, owner.userId, owner.tenantId) as ThreadRow | undefined;
      if (existing) return this.hydrate(existing);
    }
    // always a fresh id, reusing a submitted one would let a caller overwrite another user's thread
    const row: ThreadRow = {
      id: randomUUID(),
      userId: owner.userId,
      sessionId,
      title: titleFrom(firstText),
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare('INSERT INTO threads (id, tenantId, userId, sessionId, title, createdAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, owner.tenantId, row.userId, row.sessionId, row.title, row.createdAt);
    return { ...row, messages: [] };
  }

  async append(threadId: string, m: ThreadMessage): Promise<void> {
    this.db
      .prepare(
        'INSERT INTO messages (id, threadId, role, text, answerJson, outcome, dataAsOf, at, channel, unspoken) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        m.id,
        threadId,
        m.role,
        m.text,
        m.answer ? JSON.stringify(m.answer) : null,
        m.outcome,
        m.dataAsOf,
        m.at,
        m.via ?? 'text',
        m.unspoken ? 1 : null,
      );
  }

  async saveState(threadId: string, messageId: string, payload: string): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO thread_state (threadId, messageId, payload, at) VALUES (?, ?, ?, ?)
         ON CONFLICT(threadId) DO UPDATE SET messageId = excluded.messageId, payload = excluded.payload, at = excluded.at`,
      )
      .run(threadId, messageId, payload, new Date().toISOString());
  }

  async latestState(threadId: string, owner: ThreadOwner): Promise<string | null> {
    const row = this.db
      .prepare(
        'SELECT s.payload FROM thread_state s JOIN threads t ON t.id = s.threadId WHERE s.threadId = ? AND t.userId = ? AND t.tenantId = ?',
      )
      .get(threadId, owner.userId, owner.tenantId) as { payload: string } | undefined;
    return row?.payload ?? null;
  }

  async owns(threadId: string, owner: ThreadOwner): Promise<boolean> {
    const row = this.db
      .prepare('SELECT 1 AS found FROM threads WHERE id = ? AND userId = ? AND tenantId = ?')
      .get(threadId, owner.userId, owner.tenantId);
    return row !== undefined;
  }

  async countElsewhere(owner: ThreadOwner): Promise<{ tenantId: string; conversations: number }[]> {
    return this.db
      .prepare(
        'SELECT tenantId, COUNT(*) AS conversations FROM threads WHERE userId = ? AND tenantId <> ? GROUP BY tenantId ORDER BY tenantId',
      )
      .all(owner.userId, owner.tenantId) as { tenantId: string; conversations: number }[];
  }

  async listForUser(owner: ThreadOwner): Promise<ThreadSummary[]> {
    return this.db
      .prepare(
        `SELECT t.id, t.title, t.createdAt, COUNT(m.id) AS messageCount
         FROM threads t LEFT JOIN messages m ON m.threadId = t.id AND m.supersededBy IS NULL
         WHERE t.userId = ? AND t.tenantId = ?
         GROUP BY t.id, t.title, t.createdAt
         ORDER BY t.createdAt DESC`,
      )
      .all(owner.userId, owner.tenantId) as ThreadSummary[];
  }

  async search(owner: ThreadOwner, terms: readonly string[], offset: number, limit: number): Promise<ThreadSearchResult[]> {
    if (!terms.length) return [];
    const anyMessage = terms.map(() => 'instr(lower(m.text), ?) > 0').join(' OR ');
    const matches = terms
      .map(
        () => `(instr(lower(t.title), ?) > 0 OR EXISTS (
      SELECT 1 FROM messages m WHERE m.threadId = t.id AND m.supersededBy IS NULL AND instr(lower(m.text), ?) > 0
    ))`,
      )
      .join(' AND ');
    const rows = this.db
      .prepare(
        `
      SELECT t.id, t.title, t.createdAt,
        (SELECT COUNT(*) FROM messages m WHERE m.threadId = t.id AND m.supersededBy IS NULL) AS messageCount,
        COALESCE((SELECT m.text FROM messages m WHERE m.threadId = t.id AND m.supersededBy IS NULL AND (${anyMessage}) ORDER BY m.at, m.rowid LIMIT 1), t.title) AS matchText
      FROM threads t WHERE t.userId = ? AND t.tenantId = ? AND ${matches}
      ORDER BY t.createdAt DESC, t.id LIMIT ? OFFSET ?
    `,
      )
      .all(...terms, owner.userId, owner.tenantId, ...terms.flatMap((term) => [term, term]), limit, offset) as (ThreadSummary & {
      matchText: string;
    })[];
    return rows.map(({ matchText, ...row }) => ({ ...row, excerpt: searchExcerpt(matchText, terms) }));
  }

  async get(threadId: string, owner: ThreadOwner, includeSuperseded = false): Promise<Thread | null> {
    const row = this.db
      .prepare('SELECT id, userId, sessionId, title, createdAt FROM threads WHERE id = ? AND userId = ? AND tenantId = ?')
      .get(threadId, owner.userId, owner.tenantId) as ThreadRow | undefined;
    return row ? this.hydrate(row, includeSuperseded) : null;
  }

  private hydrate(row: ThreadRow, includeSuperseded = false): Thread {
    const messages = (
      this.db
        .prepare('SELECT * FROM messages WHERE threadId = ? AND (? = 1 OR supersededBy IS NULL) ORDER BY at, rowid')
        .all(row.id, Number(includeSuperseded)) as MessageRow[]
    ).map((m): ThreadMessage => ({
      id: m.id,
      role: m.role as 'user' | 'assistant',
      text: m.text,
      answer: m.answerJson ? (JSON.parse(m.answerJson) as GeneratedAnswer) : null,
      outcome: m.outcome as MessageOutcome | null,
      dataAsOf: m.dataAsOf,
      at: m.at,
      ...(m.supersededBy ? { supersededBy: m.supersededBy, supersededAt: m.supersededAt ?? undefined } : {}),
      ...(m.channel === 'voice' ? { via: 'voice' as const } : {}),
      ...(m.unspoken ? { unspoken: true as const } : {}),
    }));
    return { ...row, messages };
  }
}
