import { describe, it, expect } from 'vitest';
import { classify, FRESH_DAYS, hostOf, isBlended, isStale, KNOWN_DOMAINS, RESEARCH_BASIS, NOTHING_QUOTABLE } from '@nudge/shared';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { agedAnswer, researchAnswer } from '../src/research/research-answer';
import { expiresAt } from '../src/research/research-findings.writer';

const NOW = new Date('2026-08-04T00:00:00.000Z');

const finding = (tier: SourceTier, over: Partial<ResearchFinding> = {}): ResearchFinding => ({
  claim: 'rated to 600 volts',
  tier,
  sourceName: `${tier} source`,
  // the address carries the publisher for a maker or a seller, so the fixture host has to agree with the fixture name
  url: `https://${tier}.invalid/page`,
  publishedAt: '2026-01-01',
  fetchedAt: '2026-08-03T00:00:00.000Z',
  ...over,
});

describe('a source is placed by where it came from', () => {
  it('recognises the bodies the framework names', () => {
    expect(classify('https://www.ul.com/anything')).toBe('independent');
    expect(classify('https://designlights.org/qpl')).toBe('independent');
    expect(classify('https://www.nema.org/standards')).toBe('independent');
  });

  it('places a marketplace and a forum where they belong', () => {
    expect(classify('https://www.grainger.com/product/123')).toBe('distributor');
    expect(classify('https://old.reddit.com/r/electricians/x')).toBe('informal');
  });

  it('will not call an unknown domain the manufacturer, which is the whole danger', () => {
    expect(classify('https://some-parts-blog.invalid/breakers')).toBeNull();
  });

  it('only calls it the manufacturer when the domain was given as one', () => {
    expect(classify('https://se.com/en/product/x', ['se.com'])).toBe('manufacturer');
    expect(classify('https://se.com/en/product/x')).toBeNull();
  });

  it('matches a subdomain and a country site to the same rule', () => {
    expect(hostOf('https://www.uk.grainger.com/x')).toBe('uk.grainger.com');
    expect(classify('https://uk.grainger.com/x')).toBe('distributor');
  });

  it('returns nothing for something that is not a url at all', () => {
    expect(classify('not a url')).toBeNull();
    expect(hostOf('not a url')).toBeNull();
  });

  it('lists no domain under two tiers, or the ordering of the checks would decide the answer', () => {
    const seen = new Set<string>();
    for (const list of Object.values(KNOWN_DOMAINS)) {
      for (const d of list) {
        expect(seen.has(d), `${d} appears twice`).toBe(false);
        seen.add(d);
      }
    }
  });
});

describe('a claim goes stale at a rate that suits its source', () => {
  it('trusts a standards body far longer than a distributor page', () => {
    expect(FRESH_DAYS.independent).toBeGreaterThan(FRESH_DAYS.distributor);
    expect(FRESH_DAYS.manufacturer).toBeGreaterThan(FRESH_DAYS.distributor);
  });

  it('calls a week-old marketplace page stale and a week-old data sheet current', () => {
    const old = { fetchedAt: '2026-07-25T00:00:00.000Z' };
    expect(isStale(finding('distributor', old), NOW)).toBe(true);
    expect(isStale(finding('manufacturer', old), NOW)).toBe(false);
  });

  it('works out when a claim stops being trusted at the time it is stored', () => {
    const f = finding('manufacturer');
    const days = (expiresAt(f).getTime() - new Date(f.fetchedAt).getTime()) / 86_400_000;
    expect(days).toBe(FRESH_DAYS.manufacturer);
  });
});

describe('a research answer stands on its own sources', () => {
  it('answers from the strongest admissible source and names it', () => {
    const a = researchAnswer({
      subject: 'a breaker',
      needs: 'technical',
      findings: [finding('distributor'), finding('manufacturer')],
      now: NOW,
    });
    expect(a.spoken).toContain('Manufacturer');
    // out loud a source is named and never cited, so the date and the link stay in writing
    expect(a.spoken).toContain('According to');
    expect(a.spoken).not.toContain('2026-01-01');
    expect(a.written).toContain('2026-01-01');
  });

  it('serves no rating when every source was thrown out, and does not call that finding nothing', () => {
    // an unrecognised page and a forum cannot settle a rating, so it is withheld, but the rep is told sources existed
    const a = researchAnswer({
      subject: 'a breaker',
      needs: 'technical',
      findings: [finding('unknown'), finding('informal')],
      now: NOW,
    });
    expect(a.factualClaims).toEqual([]);
    expect(a.spoken).not.toContain('could not find');
    expect(a.spoken).toBe(NOTHING_QUOTABLE);
  });

  it('never claims a line can be supplied on a manufacturer page alone', () => {
    const a = researchAnswer({
      subject: 'a breaker',
      needs: 'availability',
      findings: [finding('seller'), finding('manufacturer')],
      now: NOW,
    });
    expect(a.spoken).toContain('Seller');
  });

  it('answers who works somewhere from an informal source, and says that is what it rests on', () => {
    // LinkedIn is named for exactly this, so barring it would be stricter than asked for
    const a = researchAnswer({
      subject: 'their Ohio plant',
      needs: 'background',
      findings: [finding('informal', { claim: 'their plant manager is listed as J Smith' })],
      now: NOW,
    });
    expect(a.spoken).toContain('J Smith');
    expect(a.spoken).toContain('lead rather than a fact');
  });

  it('does not hedge a background claim that came from a published source', () => {
    const a = researchAnswer({
      subject: 'their Ohio plant',
      needs: 'background',
      findings: [finding('trade_press', { claim: 'they announced a new line' })],
      now: NOW,
    });
    expect(a.spoken).not.toContain('lead rather than a fact');
  });

  it('defers a code question rather than answering it', () => {
    const a = researchAnswer({
      subject: 'a breaker',
      needs: 'technical',
      findings: [finding('independent')],
      now: NOW,
      aboutCode: true,
    });
    expect(a.spoken).toContain('authority having jurisdiction');
    expect(a.factualClaims).toEqual([]);
  });

  it('keeps the url out of what is spoken, since a rep is driving', () => {
    const a = researchAnswer({
      subject: 'a breaker',
      needs: 'technical',
      findings: [finding('manufacturer')],
      now: NOW,
    });
    expect(a.spoken).not.toContain('http');
    expect(a.written).toContain('http');
  });

  it('is never more than medium confidence, and never says it came from their data', () => {
    const a = researchAnswer({
      subject: 'a breaker',
      needs: 'technical',
      findings: [finding('manufacturer')],
      now: NOW,
    });
    expect(a.framing?.confidence).toBe('medium');
    expect(a.framing?.basis).toEqual([RESEARCH_BASIS]);
    expect(isBlended(a.framing?.basis ?? [])).toBe(false);
  });

  it('serves an aged source with the caveat rather than silently', () => {
    const a = agedAnswer('a breaker', finding('manufacturer', { fetchedAt: '2025-01-01T00:00:00.000Z' }));
    expect(a.spoken).toContain('worth confirming');
    expect(a.framing?.confidence).toBe('low');
  });
});

describe('the two grounding regimes cannot be mixed', () => {
  it('spots a basis line that claims both their data and a web page', () => {
    expect(isBlended([RESEARCH_BASIS, 'their own transaction data'])).toBe(true);
    expect(isBlended([RESEARCH_BASIS, 'inference from the account profile'])).toBe(false);
    expect(isBlended(['their own transaction data'])).toBe(false);
  });
});
