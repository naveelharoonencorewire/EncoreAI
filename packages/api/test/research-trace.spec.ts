import { describe, expect, it } from 'vitest';
import { LOOKUP_TOO_SLOW, RESEARCH_OFF } from '@nudge/shared';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { researchOutcome, researchTrace } from '../src/research/research-trace';

const NOW = new Date('2026-09-14T12:00:00.000Z');

function finding(tier: SourceTier, fetchedAt = NOW.toISOString()): ResearchFinding {
  return { claim: 'a claim', tier, sourceName: tier, url: `https://${tier}.example.com/p`, publishedAt: null, fetchedAt };
}

describe('a research turn says why it did not answer', () => {
  it('tells nothing found apart from found and thrown away', () => {
    expect(researchOutcome({ subject: 'x', needs: 'technical', findings: [], now: NOW }, null)).toBe('nothing_found');
    expect(researchOutcome({ subject: 'x', needs: 'technical', findings: [finding('unknown')], now: NOW }, null)).toBe('nothing_quotable');
  });

  it('tells a timeout apart from an empty web, since a fallback would be wrong on one and not the other', () => {
    expect(researchOutcome({ subject: 'x', needs: 'technical', findings: [], now: NOW }, LOOKUP_TOO_SLOW)).toBe('too_slow');
    expect(researchOutcome({ subject: 'x', needs: 'technical', findings: [], now: NOW }, RESEARCH_OFF)).toBe('not_switched_on');
  });

  it('tells stale apart from unusable', () => {
    // a source that may carry the claim but is past its window, which is not the same as one that could never carry it
    const old = finding('manufacturer', new Date(NOW.getTime() - 200 * 86_400_000).toISOString());
    expect(researchOutcome({ subject: 'x', needs: 'technical', findings: [old], now: NOW }, null)).toBe('only_stale');
  });

  it('says answered when something cleared', () => {
    expect(researchOutcome({ subject: 'x', needs: 'technical', findings: [finding('manufacturer')], now: NOW }, null)).toBe('answered');
  });

  it('says a code question was deferred rather than that nothing was found', () => {
    expect(researchOutcome({ subject: 'x', needs: 'technical', aboutCode: true, findings: [], now: NOW }, null)).toBe('code_deferred');
  });

  it('writes one line carrying everything a later reading has to classify on', () => {
    const line = researchTrace({
      subject: 'VIVE system',
      heardNeeds: 'availability',
      needs: 'technical',
      maker: null,
      findings: [finding('unknown'), finding('trade_press')],
      outcome: 'nothing_quotable',
      ms: 33315,
    });
    expect(line).toContain('"VIVE system"');
    expect(line).toContain('availability->technical');
    expect(line).toContain('no maker');
    expect(line).toContain('unknown,trade_press');
    expect(line).toContain('nothing_quotable');
    expect(line).toContain('33s');
  });

  it('does not write an arrow when the need was not changed', () => {
    const line = researchTrace({
      subject: 'Lutron',
      heardNeeds: 'technical',
      needs: 'technical',
      maker: 'Lutron',
      findings: [],
      outcome: 'nothing_found',
      ms: 900,
    });
    expect(line).not.toContain('->');
    expect(line).toContain('maker Lutron');
  });
});
