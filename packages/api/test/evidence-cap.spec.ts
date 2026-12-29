import { describe, expect, it } from 'vitest';
import type { CustomerRef, Whisper, WhisperCategory } from '@nudge/shared';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { withinBytes } from '../src/tools/briefing-tools';
import { EVIDENCE_MAX_BYTES } from '../src/tools/tool-limits';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';

// what the writer is handed stays under a byte cap, and a record past it starts the next page so none is lost

const acme: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

function whisper(i: number, category: WhisperCategory, length: number): Whisper {
  return {
    id: `w${i}`,
    custId: 1,
    customerName: acme.name,
    category,
    channelId: 700 + i,
    channelDescription: category,
    text: `Line number ${i}. ${'x'.repeat(length)}`,
    productCategory: null,
    opportunityGap: null,
    realisticOpportunity: null,
    revenueImpact: null,
    grossProfitImpact: null,
    rank: null,
    shortText: null,
    spokenText: null,
    evidence: { asOf: '2026-08-01', source: 'NudgeWhispers' },
  };
}

class LongWhispers extends MockDataProvider {
  override async getWhispers(_custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    return Array.from({ length: 8 }, (_, i) => whisper(i + 1, categories[0] ?? 'Operations', 2000));
  }
}

const run = (tool: 'GetWhispersByCategory' | 'GetCustomerBriefing', startAt?: number) =>
  new SalesToolRouter(new LongWhispers(), new CacheService()).run({
    tool,
    customer: acme,
    category: tool === 'GetWhispersByCategory' ? 'Operations' : null,
    scope: scopeFromToken('dana'),
    startAt,
  });

describe('the evidence handed to the writer has a byte cap', () => {
  it('cuts a feed page at the cap and starts the next page at the first record left out', async () => {
    const first = await run('GetWhispersByCategory');
    expect(Buffer.byteLength(JSON.stringify(first.whispers), 'utf8')).toBeLessThanOrEqual(EVIDENCE_MAX_BYTES);
    expect(first.whispers.length).toBe(3);
    expect(first.nextStartAt).toBe(4);
    expect(first.partial).toBe(true);
    const second = await run('GetWhispersByCategory', first.nextStartAt ?? 1);
    expect(second.whispers[0].text).toContain('number 4');
  });

  it('marks a briefing cut at the cap as partial', async () => {
    const b = await run('GetCustomerBriefing');
    expect(Buffer.byteLength(JSON.stringify(b.whispers), 'utf8')).toBeLessThanOrEqual(EVIDENCE_MAX_BYTES);
    expect(b.partial).toBe(true);
  });

  it('keeps one record however long, and keeps the order', () => {
    const long = [whisper(1, 'Operations', 9000), whisper(2, 'Operations', 10)];
    expect(withinBytes(long, EVIDENCE_MAX_BYTES).map((w) => w.id)).toEqual(['w1']);
    const short = [whisper(1, 'Operations', 10), whisper(2, 'Operations', 10)];
    expect(withinBytes(short, EVIDENCE_MAX_BYTES).map((w) => w.id)).toEqual(['w1', 'w2']);
  });
});
