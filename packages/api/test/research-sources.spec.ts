import { describe, it, expect } from 'vitest';
import { attribute, CERTIFICATION_TERMS, isEvidence, listingCaveat, outranks, RESEARCH_OFF, SOURCE_TIERS, TIER_RULES } from '@nudge/shared';

import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { admissible, allowed, needsListingCaveat, NoResearchProvider, strongest } from '../src/research/research.provider';

const finding = (tier: SourceTier, claim = 'rated to 600 volts'): ResearchFinding => ({
  claim,
  tier,
  sourceName: `${tier} source`,
  url: `https://example.invalid/${tier}`,
  publishedAt: '2026-01-01',
  fetchedAt: new Date().toISOString(),
});

describe('the source hierarchy is theirs, and it has an order', () => {
  it('ranks every tier distinctly, so two sources can always be told apart', () => {
    const ranks = SOURCE_TIERS.map((t) => TIER_RULES[t].rank);
    expect(new Set(ranks).size).toBe(SOURCE_TIERS.length);
  });

  it('puts a data sheet above a distributor listing and never the reverse', () => {
    expect(outranks('manufacturer', 'distributor')).toBe(true);
    expect(outranks('distributor', 'manufacturer')).toBe(false);
  });

  it('lets only their own records say whether they can supply something', () => {
    for (const t of SOURCE_TIERS) {
      expect(TIER_RULES[t].mayEstablishAvailability).toBe(t === 'seller');
    }
  });

  it('says in one place which tiers answer a rating question, and the admission rule agrees with it', () => {
    // a table saying a distributor cannot carry a technical claim while the admission rule lets it through passes both tests on their own
    for (const t of SOURCE_TIERS) {
      expect(allowed(t, 'technical')).toBe(TIER_RULES[t].technicalClaim !== 'no');
    }
  });

  it('marks only the maker and a standards body as authoritative, and the resellers as second hand', () => {
    const authoritative = SOURCE_TIERS.filter((t) => TIER_RULES[t].technicalClaim === 'authoritative');
    const second = SOURCE_TIERS.filter((t) => TIER_RULES[t].technicalClaim === 'second_hand');
    expect(authoritative).toEqual(['manufacturer', 'independent']);
    expect(second).toEqual(['seller', 'distributor', 'trade_press']);
  });

  it('knows which sources are published and which are somebody talking', () => {
    expect(isEvidence('informal')).toBe(false);
    expect(isEvidence('trade_press')).toBe(true);
  });

  it('lets any source answer news, company background or who works somewhere', () => {
    // these are not restricted, and LinkedIn is named for finding people
    for (const t of SOURCE_TIERS) expect(allowed(t, 'background')).toBe(true);
  });

  it('lets a listing carry a technical claim, since their framework asks for the best source and not for silence', () => {
    expect(allowed('manufacturer', 'technical')).toBe(true);
    expect(allowed('distributor', 'technical')).toBe(true);
    expect(allowed('seller', 'technical')).toBe(true);
  });

  it('still bars a forum, and a page on a site nothing recognises, from settling a rating', () => {
    expect(allowed('informal', 'technical')).toBe(false);
    expect(allowed('unknown', 'technical')).toBe(false);
  });

  it('lets a named publication answer, since an unrecognised page is not filed beside it', () => {
    // in a shared tier, admitting a trade publication would admit any page at all
    expect(allowed('trade_press', 'technical')).toBe(true);
    expect(allowed('unknown', 'technical')).toBe(false);
  });

  it('says what a second hand source is standing on rather than reporting it bare', () => {
    for (const t of ['seller', 'distributor', 'trade_press'] as const) {
      expect(needsListingCaveat(t, 'technical')).toBe(true);
      expect(listingCaveat(t)).toContain(TIER_RULES[t].spoken);
    }
    expect(needsListingCaveat('manufacturer', 'technical')).toBe(false);
  });
});

describe('a claim is dropped when its source cannot carry it', () => {
  it('keeps a marketplace listing for a rating but never above the manufacturer', () => {
    const kept = admissible([finding('distributor'), finding('manufacturer')], 'technical');
    expect(kept.map((f) => f.tier)).toEqual(['distributor', 'manufacturer']);
    // the answer reports one source and it is the strongest, so the listing never displaces the data sheet
    expect(strongest(kept)?.tier).toBe('manufacturer');
  });

  it('throws out an unrecognised page asked for a rating', () => {
    const kept = admissible([finding('unknown'), finding('manufacturer')], 'technical');
    expect(kept.map((f) => f.tier)).toEqual(['manufacturer']);
  });

  it('will not let the wider market say what this seller can supply', () => {
    // widening what answers a product question must never widen this one, since no published page knows their stock
    for (const t of SOURCE_TIERS) expect(allowed(t, 'availability')).toBe(t === 'seller');
  });

  it('takes the strongest source outright rather than averaging two', () => {
    const best = strongest([finding('trade_press'), finding('independent'), finding('distributor')]);
    expect(best?.tier).toBe('independent');
  });

  it('has nothing to be strongest when everything was thrown out', () => {
    expect(strongest([])).toBeNull();
  });
});

describe('research is attributed or it is not said', () => {
  it('carries the source and the date with the claim', () => {
    // who published it, since a document title is no name for a source
    const said = attribute(finding('manufacturer'));
    expect(said).toContain('rated to 600 volts');
    expect(said).toContain('Example');
    expect(said).toContain('2026-01-01');
  });

  it('still names the source when the date is unknown', () => {
    const said = attribute({ ...finding('manufacturer'), publishedAt: null });
    expect(said).toContain('Example');
  });

  it('keeps the certification words apart, since they do not mean the same thing', () => {
    expect(new Set(CERTIFICATION_TERMS).size).toBe(CERTIFICATION_TERMS.length);
    expect(CERTIFICATION_TERMS).toContain('listed');
    expect(CERTIFICATION_TERMS).toContain('designed to meet');
  });
});

describe('with no fetcher behind it, research says so rather than guessing', () => {
  it('returns nothing and explains itself', async () => {
    const r = await new NoResearchProvider().look({
      question: 'what is the interrupting rating',
      subject: 'a breaker',
      needs: 'technical',
    });
    expect(r.findings).toEqual([]);
    // saying it found nothing would claim a search that never ran, which is the same fault as inventing a figure
    expect(r.message).toBe(RESEARCH_OFF);
    expect(r.message).not.toContain('could not find');
  });
});
