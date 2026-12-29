import { Injectable, Logger } from '@nestjs/common';
import sql from 'mssql';
import { FRESH_DAYS } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import { qualified } from '../data/app-table-names';
import type { AppSqlPool } from '../data/app-sql-pool';
import { writingTenant } from '../data/writing-tenant';

export const RESEARCH_FINDINGS_WRITER = Symbol('RESEARCH_FINDINGS_WRITER');

export interface FindingRow {
  finding: ResearchFinding;
  subject: string;
  custId: number | null;
  query: string;
  correlationId: string;
}

export interface ResearchFindingsWriter {
  record(row: FindingRow): void;
}

@Injectable()
export class NoopResearchFindingsWriter implements ResearchFindingsWriter {
  record(): void {
    // nothing to write to
  }
}

export function expiresAt(finding: ResearchFinding): Date {
  const fetched = new Date(finding.fetchedAt).getTime();
  return new Date(fetched + FRESH_DAYS[finding.tier] * 86_400_000);
}

@Injectable()
export class SqlResearchFindingsWriter implements ResearchFindingsWriter {
  private readonly logger = new Logger('research-findings');
  private failures = 0;

  constructor(private readonly pool: AppSqlPool) {}

  // fire and forget, since a rep must never lose an answer because the record of where it came from could not be filed
  record(row: FindingRow): void {
    void this.insert(row).catch((err: unknown) => {
      this.failures += 1;
      if (this.failures <= 3) {
        this.logger.warn(`could not write finding for ${row.subject}: ${(err as Error).message}`);
      } else if (this.failures % 50 === 0) {
        this.logger.warn(`research findings still failing (${this.failures} dropped)`);
      }
    });
  }

  private async insert(row: FindingRow): Promise<void> {
    const pool = await this.pool.connect();
    const f = row.finding;
    await pool
      .request()
      .input('tenantId', sql.NVarChar(50), writingTenant(this.pool.tenantId))
      .input('subject', sql.NVarChar(400), row.subject)
      .input('custId', sql.Int, row.custId)
      .input('query', sql.NVarChar(1000), row.query)
      .input('findingText', sql.NVarChar(sql.MAX), f.claim)
      .input('sourceName', sql.NVarChar(400), f.sourceName)
      .input('sourceUrl', sql.NVarChar(2000), f.url)
      .input('publishedAt', sql.DateTime2, f.publishedAt ? new Date(f.publishedAt) : null)
      .input('retrievedAt', sql.DateTime2, new Date(f.fetchedAt))
      .input('expiresAt', sql.DateTime2, expiresAt(f))
      .input('tier', sql.NVarChar(20), f.tier)
      .input('correlationId', sql.NVarChar(64), row.correlationId)
      .query(
        `INSERT INTO ${qualified('researchFindings')}
           (TenantId, Subject, CustId, Query, FindingText, SourceName, SourceUrl,
            PublishedAt, RetrievedAt, ExpiresAt, Tier, CorrelationId)
         VALUES
           (@tenantId, @subject, @custId, @query, @findingText, @sourceName, @sourceUrl,
            @publishedAt, @retrievedAt, @expiresAt, @tier, @correlationId)`,
      );
  }
}
