import { describe, expect, it } from 'vitest';
import { NOTHING_FOUND, NOTHING_QUOTABLE, ONLY_STALE, UNCONFIRMED_LINE } from '@nudge/shared';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { discardReport, researchAnswer } from '../src/research/research-answer';

const NOW = new Date('2026-08-26T12:00:00.000Z');

function finding(tier: SourceTier, fetchedAt = NOW.toISOString()): ResearchFinding {
  return {
    claim: 'The QO120 is rated 20 A.',
    tier,
    sourceName: 'somewhere',
    url: `https://${tier}.example.com/page`,
    publishedAt: null,
    fetchedAt,
  };
}

describe('a research answer says WHY it is not answering', () => {
  it('says nothing was found only when nothing was found', () => {
    const a = researchAnswer({ subject: 'QO120', needs: 'technical', findings: [], now: NOW });
    expect(a.spoken).toBe(NOTHING_FOUND);
  });

  it('does not claim nothing was found when sources were found and thrown out', () => {
    const a = researchAnswer({ subject: 'QO120', needs: 'technical', findings: [finding('unknown')], now: NOW });
    expect(a.spoken).not.toBe(NOTHING_FOUND);
    expect(a.spoken).toBe(NOTHING_QUOTABLE);
  });

  it('still withholds the claim itself when the only page is one nothing recognises', () => {
    const a = researchAnswer({ subject: 'QO120', needs: 'technical', findings: [finding('unknown')], now: NOW });
    expect(a.spoken).not.toContain('20 A');
    expect(a.factualClaims).toEqual([]);
  });

  it('answers off a named publication and says that is what it stood on', () => {
    // widened deliberately, since a rating is rarely on the maker's own page and refusing everything else reads as finding nothing
    const a = researchAnswer({ subject: 'QO120', needs: 'technical', findings: [finding('trade_press')], now: NOW });
    expect(a.spoken).toContain('20 A');
    expect(a.spoken).toContain('trade publication');
  });

  it('separates a stale answer from an absent one', () => {
    // a manufacturer page is good for 90 days, so this one is long past
    const old = finding('manufacturer', new Date('2026-01-01T00:00:00.000Z').toISOString());
    const a = researchAnswer({ subject: 'QO120', needs: 'technical', findings: [old], now: NOW });
    expect(a.spoken).toBe(ONLY_STALE);
  });

  it('tells the rep who settles availability, which no web page can', () => {
    const a = researchAnswer({ subject: 'QO120', needs: 'availability', findings: [finding('manufacturer')], now: NOW });
    expect(a.spoken).toContain(UNCONFIRMED_LINE);
  });

  it('answers normally when a source can carry the claim', () => {
    const a = researchAnswer({ subject: 'QO120', needs: 'technical', findings: [finding('manufacturer')], now: NOW });
    expect(a.spoken).toContain('20 A');
  });
});

describe('a discard is reported so it does not look like an empty search', () => {
  it('reports the tiers that were thrown away', () => {
    const r = discardReport({ subject: 'QO120', needs: 'technical', findings: [finding('unknown')], now: NOW });
    expect(r).toContain('found 1');
    expect(r).toContain('unknown');
  });

  it('says nothing when the search genuinely returned nothing', () => {
    expect(discardReport({ subject: 'QO120', needs: 'technical', findings: [], now: NOW })).toBeNull();
  });

  it('says nothing when the findings were served', () => {
    const r = discardReport({ subject: 'QO120', needs: 'technical', findings: [finding('manufacturer')], now: NOW });
    expect(r).toBeNull();
  });
});
