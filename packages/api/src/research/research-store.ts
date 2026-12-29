import { Injectable, Logger } from '@nestjs/common';
import sql from 'mssql';
import { FRESH_DAYS, isStale, makerWordsIn } from '@nudge/shared';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { qualified } from '../data/app-table-names';
import { withoutAddressToAi } from './addressed-to-ai';
import type { AppSqlPool } from '../data/app-sql-pool';
import { writingTenant } from '../data/writing-tenant';

export interface RememberedFinding {
  finding: ResearchFinding;
  question: string;
  // the subject it was filed under, which the model words differently between turns, so the reader compares the two and needs no exact match
  subject?: string;
}

export interface ResearchStore {
  recent(subject: string, since: Date): Promise<RememberedFinding[]>;
}

export const LOOKBACK_DAYS = Math.max(...Object.values(FRESH_DAYS));

const HELD_ROWS = 40;

@Injectable()
export class NoResearchStore implements ResearchStore {
  async recent(): Promise<RememberedFinding[]> {
    return [];
  }
}

// or two questions are called the same because both open "what is the"
const EMPTY_WORDS = new Set([
  'a',
  'about',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'by',
  'can',
  'do',
  'does',
  'for',
  'from',
  'has',
  'have',
  'how',
  'in',
  'is',
  'it',
  'its',
  'me',
  'much',
  'of',
  'on',
  'or',
  'our',
  'so',
  'tell',
  'that',
  'the',
  'their',
  'there',
  'they',
  'this',
  'to',
  'us',
  'was',
  'we',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'you',
  'your',
]);

// the shortenings a rep says for one property, so writing max for maximum still finds what is held
const SAME_WORD: Readonly<Record<string, string>> = {
  max: 'maximum',
  min: 'minimum',
  temp: 'temperature',
  rated: 'rating',
  spec: 'specification',
};

export function questionWords(question: string): Set<string> {
  const words = question
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !EMPTY_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
    .map((w) => SAME_WORD[w] ?? w);
  return new Set(words);
}

// the subject is already matched on, and leaving its own words in lets a long one drown out what the rep actually asked about it
function asksAbout(question: string, subject: string): Set<string> {
  const held = questionWords(subject);
  return new Set([...questionWords(question)].filter((w) => !held.has(w)));
}

export function sameQuestion(asked: string, held: string, subject: string): boolean {
  const a = asksAbout(asked, subject);
  const b = asksAbout(held, subject);
  // every word one side asks about has to be on the other, since a single different one is another property, another value or a not
  return a.size === b.size && [...a].every((w) => b.has(w));
}

function plain(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// "Vive system" searches HTC and "Lutron Vive system" searches Lutron, and containment alone would make those one subject
export function namesAMakerTheOtherLacks(asked: string, held: string): boolean {
  const known = new Set([...plain(held).split(' '), ...makerWordsIn(held)]);
  return makerWordsIn(asked).some((w) => !known.has(w));
}

export function sameSubject(asked: string, held: string): boolean {
  const a = plain(asked);
  const b = plain(held);
  if (a.length === 0 || b.length === 0) return false;
  if (namesAMakerTheOtherLacks(asked, held)) return false;
  // padded so the containment is whole words, or ABB would be found inside a dozen names that merely spell it
  return ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `);
}

export function reusable(rows: readonly RememberedFinding[], question: string, subject: string, now: Date): ResearchFinding[] {
  const matching = rows.filter(
    (r) =>
      (r.subject === undefined || sameSubject(subject, r.subject)) &&
      sameQuestion(question, r.question, subject) &&
      !isStale(r.finding, now),
  );
  // a page searched twice is written twice, so only its newest search is read back, and every claim that search took from it
  const newest = new Map<string, number>();
  for (const r of matching) newest.set(r.finding.url, Math.max(newest.get(r.finding.url) ?? 0, Date.parse(r.finding.fetchedAt)));
  const seen = new Set<string>();
  return matching
    .filter((r) => Date.parse(r.finding.fetchedAt) === newest.get(r.finding.url))
    .filter((r) => {
      const key = `${r.finding.url}
${r.finding.claim}`;
      return !seen.has(key) && seen.add(key);
    })
    .map((r) => ({ ...r.finding, claim: withoutAddressToAi(r.finding.claim) }))
    .filter((f) => f.claim.length > 0);
}

interface FindingRowRead {
  Subject: string | null;
  Query: string | null;
  FindingText: string;
  SourceName: string | null;
  SourceUrl: string;
  PublishedAt: Date | null;
  RetrievedAt: Date;
  Tier: string | null;
}

@Injectable()
export class SqlResearchStore implements ResearchStore {
  private readonly logger = new Logger('research-store');

  constructor(private readonly pool: AppSqlPool) {}

  async recent(subject: string, since: Date): Promise<RememberedFinding[]> {
    const pool = await this.pool.connect();
    const res = await pool
      .request()
      .input('tenantId', sql.NVarChar(50), writingTenant(this.pool.tenantId))
      .input('subject', sql.NVarChar(400), subject)
      .input('since', sql.DateTime2, since)
      .query<FindingRowRead>(
        // CHARINDEX, since with LIKE a wildcard the model wrote would change the query
        `SELECT TOP (${HELD_ROWS}) Subject, Query, FindingText, SourceName, SourceUrl, PublishedAt, RetrievedAt, Tier
           FROM ${qualified('researchFindings')}
          WHERE TenantId = @tenantId AND RetrievedAt >= @since
            AND (Subject = @subject OR CHARINDEX(@subject, Subject) > 0 OR CHARINDEX(Subject, @subject) > 0)
          ORDER BY RetrievedAt DESC, FindingId`,
      );

    return res.recordset.map((r) => this.read(r)).filter((r): r is RememberedFinding => r !== null);
  }

  // a row with no tier is not served, since guessing one would hand it a rule it never earned
  private read(row: FindingRowRead): RememberedFinding | null {
    if (!row.Tier || !(row.Tier in FRESH_DAYS)) {
      this.logger.debug(`held finding from ${row.SourceUrl} has no usable tier, so it is not served back`);
      return null;
    }
    return {
      question: row.Query ?? '',
      subject: row.Subject ?? undefined,
      finding: {
        claim: row.FindingText,
        tier: row.Tier as SourceTier,
        sourceName: row.SourceName ?? row.SourceUrl,
        url: row.SourceUrl,
        publishedAt: row.PublishedAt ? row.PublishedAt.toISOString() : null,
        fetchedAt: row.RetrievedAt.toISOString(),
      },
    };
  }
}
