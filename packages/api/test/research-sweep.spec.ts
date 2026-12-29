import { describe, it, expect } from 'vitest';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { findingsFrom, searchPrompt, tidyClaim, tierOf } from '../src/research/web-search';
import { byStrength, carriesSeveral, isPrimary, RESEARCH_SPOKEN_N, RESEARCH_TOP_N } from '../src/research/research.provider';
import { researchAnswer } from '../src/research/research-answer';

// nothing else catches the sweep going back to one source, which is what this file is for

const NOW = new Date('2026-08-14T00:00:00.000Z');
const FETCHED = NOW.toISOString();

const finding = (tier: SourceTier, claim: string, url = `https://example.invalid/${tier}`): ResearchFinding => ({
  claim,
  tier,
  sourceName: `${tier} source`,
  url,
  publishedAt: null,
  fetchedAt: FETCHED,
});

describe('a breadth question is searched from several angles, not one', () => {
  it('tells the model each angle is its own search, since one pass takes what ranked first and stops', () => {
    for (const needs of ['people', 'background'] as const) {
      const p = searchPrompt('Acme Supply', needs, null);
      expect(p).toContain('SEPARATE web search');
      expect(p).toContain('do not merge them into a single query');
    }
  });

  it('names at least five distinct angles, lettered so none can be read as a restatement', () => {
    for (const needs of ['people', 'background'] as const) {
      const angles = searchPrompt('Acme Supply', needs, null)
        .split('\n')
        .filter((l) => /^[a-z]\. /.test(l));
      expect(angles.length).toBeGreaterThanOrEqual(5);
      expect(new Set(angles).size).toBe(angles.length);
      for (const a of angles) expect(a).toContain('Acme Supply');
    }
  });

  it('sends a people question at the company page rather than its job adverts', () => {
    const p = searchPrompt('Acme Supply', 'people', null);
    expect(p).toContain('LinkedIn company page');
    expect(p).toContain('not its job adverts');
    expect(p).toContain('treat a job advert as a source about hiring rather than about people');
  });

  it('reaches the posts on their own blog rather than only its index', () => {
    const p = searchPrompt('Acme Supply', 'background', null);
    expect(p).toContain('individual posts rather than just the index');
  });

  it('asks for as many facts as the answer is willing to report, so the two cannot drift apart', () => {
    expect(searchPrompt('Acme Supply', 'background', null)).toContain(`up to ${RESEARCH_TOP_N}`);
  });

  it('forbids the markdown that would otherwise have to be stripped back out', () => {
    const p = searchPrompt('Acme Supply', 'people', null);
    expect(p).toContain('Do not number them');
    expect(p).toContain('do not use bold');
  });

  it('leaves a settled question as a single ask, since one authority answers it', () => {
    for (const needs of ['technical', 'availability'] as const) {
      expect(searchPrompt('a breaker', needs, null)).not.toContain('SEPARATE web search');
    }
  });

  it('carries the identity rule and the supply rule whatever is being asked', () => {
    for (const needs of ['people', 'background', 'technical', 'availability'] as const) {
      const p = searchPrompt('Acme Supply', needs, null);
      expect(p).toContain('Companies share names');
      expect(p).toContain('Acme Supply');
      expect(p).toContain('Never say whether a product can be supplied');
    }
  });

  it('scopes to the site the rep named and says so when nothing names it', () => {
    const p = searchPrompt('Acme Supply', 'background', 'Ohio');
    expect(p).toContain('Ohio');
    expect(p).toContain('say that is what it is');
    expect(searchPrompt('Acme Supply', 'background', null)).not.toContain('Prefer anything about their');
  });
});

describe('a claim is cleaned of the markup it arrives wrapped in', () => {
  it('strips the inline citation a rep must never hear read out', () => {
    expect(tidyClaim('Acme opened a plant ([Trade Weekly](https://x.invalid/a)).')).toBe('Acme opened a plant.');
  });

  it('takes the asterisks off a title set in italics and leaves arithmetic alone', () => {
    expect(tidyClaim('It is evaluated to UL 943, *Ground-Fault Circuit-Interrupters*, in the United States.')).toBe(
      'It is evaluated to UL 943, Ground-Fault Circuit-Interrupters, in the United States.',
    );
    expect(tidyClaim('A 2 * 3 panel')).toBe('A 2 3 panel');
  });

  it('drops a list preamble and the numbering under it', () => {
    expect(tidyClaim('Here is what I found: 1. Acme opened a plant')).toBe('Acme opened a plant');
    expect(tidyClaim('2) Acme named a president')).toBe('Acme named a president');
    expect(tidyClaim('- Acme opened a plant')).toBe('Acme opened a plant');
  });

  it('removes emphasis without touching an underscore inside a word', () => {
    expect(tidyClaim('**Acme** opened a plant')).toBe('Acme opened a plant');
    expect(tidyClaim('the part_number is unchanged')).toBe('the part_number is unchanged');
  });

  it('leaves a plain sentence exactly as it was', () => {
    expect(tidyClaim('Acme Supply named J Smith as president.')).toBe('Acme Supply named J Smith as president.');
  });
});

describe('one finding per citation, and the claim is what that citation sits behind', () => {
  const first = 'Acme opened a plant in Ohio.';
  const second = ' Acme named J Smith as president.';
  const text = first + second;
  const cite = (
    start: number,
    url: string,
    title?: string,
  ): { type: string; url: string; title?: string; start_index: number; end_index: number } => ({
    type: 'url_citation',
    url,
    title,
    start_index: start,
    end_index: start,
  });

  it('splits the text at its citations rather than crediting one source with all of it', () => {
    const got = findingsFrom(
      text,
      [cite(first.length, 'https://trade.invalid/a', 'Trade Weekly'), cite(text.length, 'https://acme.invalid/team', 'Our team')],
      FETCHED,
    );
    expect(got.map((f) => f.claim)).toEqual(['Acme opened a plant in Ohio.', 'Acme named J Smith as president.']);
  });

  it('reads the citations in the order they appear, whatever order they arrived in', () => {
    const got = findingsFrom(
      text,
      [cite(text.length, 'https://acme.invalid/team'), cite(first.length, 'https://trade.invalid/a')],
      FETCHED,
    );
    expect(got.map((f) => f.url)).toEqual(['https://trade.invalid/a', 'https://acme.invalid/team']);
  });

  it('makes no finding of a citation with nothing in front of it', () => {
    expect(findingsFrom(text, [cite(0, 'https://trade.invalid/a')], FETCHED)).toEqual([]);
  });

  it('ignores anything that is not a url citation', () => {
    const got = findingsFrom(text, [{ ...cite(first.length, 'https://trade.invalid/a'), type: 'file_citation' }], FETCHED);
    expect(got).toEqual([]);
  });

  it('falls back to the host when the citation carries no title', () => {
    const got = findingsFrom(text, [cite(first.length, 'https://www.trade.invalid/a')], FETCHED);
    expect(got[0].sourceName).toBe('trade.invalid');
  });

  it('never invents a publication date, since the search tool gives none', () => {
    const got = findingsFrom(text, [cite(first.length, 'https://trade.invalid/a', 'Trade Weekly')], FETCHED);
    expect(got[0].publishedAt).toBeNull();
  });

  it('reads an unknown domain as trade press rather than as the manufacturer', () => {
    expect(tierOf('https://some-parts-blog.invalid/x', [])).toBe('unknown');
    expect(tierOf('https://se.invalid/x', ['se.invalid'])).toBe('manufacturer');
  });
});

describe('a breadth answer reports what it found and speaks less than it shows', () => {
  const five = [
    finding('trade_press', 'a trade journal covered their expansion', 'https://trade.invalid/a'),
    finding('seller', 'they have bought from us for nine years', 'https://records.invalid/a'),
    finding('distributor', 'they are listed as a stocking location', 'https://dist.invalid/a'),
    finding('manufacturer', 'they carry the full breaker line', 'https://mfr.invalid/a'),
    finding('independent', 'their Ohio site holds a current listing', 'https://ul.invalid/a'),
  ];

  it('knows which questions want a list and which want one authority', () => {
    expect(carriesSeveral('people')).toBe(true);
    expect(carriesSeveral('background')).toBe(true);
    expect(carriesSeveral('technical')).toBe(false);
    expect(carriesSeveral('availability')).toBe(false);
  });

  it('orders the strongest source first', () => {
    expect(byStrength(five).map((f) => f.tier)).toEqual(['seller', 'manufacturer', 'independent', 'distributor', 'trade_press']);
  });

  it("puts the company's own pages and a regulator's filings first inside a tier, and leaves a name word other sites share alone", () => {
    const web = [
      finding('unknown', 'a local paper covered a new campus', 'https://bossierpress.com/a'),
      finding('unknown', 'results were filed for the year', 'https://www.sec.gov/Archives/a'),
      finding('unknown', 'a region opened', 'https://press.aboutamazon.com/a'),
      finding('trade_press', 'a trade journal covered it', 'https://trade.invalid/a'),
    ];
    expect(byStrength(web, 'background', 'AMAZON AWS').map((f) => f.url)).toEqual([
      'https://trade.invalid/a',
      'https://www.sec.gov/Archives/a',
      'https://press.aboutamazon.com/a',
      'https://bossierpress.com/a',
    ]);
    expect(isPrimary('https://www.powermag.com/a', 'Power Solutions LLC')).toBe(false);
  });

  it('writes every one of them out, where a single-source answer would have shown one', () => {
    const a = researchAnswer({ subject: 'Acme Supply', needs: 'background', findings: five, now: NOW });
    for (const f of five) expect(a.written).toContain(f.claim);
  });

  it('says fewer out loud than it shows, since a rep is driving', () => {
    const a = researchAnswer({ subject: 'Acme Supply', needs: 'background', findings: five, now: NOW });
    const said = five.filter((f) => a.spoken.includes(f.claim));
    expect(said.length).toBe(RESEARCH_SPOKEN_N);
    expect(RESEARCH_SPOKEN_N).toBeLessThan(RESEARCH_TOP_N);
  });

  it('still answers a technical question from one source alone', () => {
    const a = researchAnswer({ subject: 'a breaker', needs: 'technical', findings: five, now: NOW });
    expect(a.written).toContain('they carry the full breaker line');
    expect(a.written).not.toContain('their Ohio site holds a current listing');
  });

  it('lists a page once however many claims it carried', () => {
    const twice = [
      finding('trade_press', 'they opened a plant', 'https://trade.invalid/a'),
      finding('trade_press', 'they hired forty people', 'https://trade.invalid/a'),
    ];
    const a = researchAnswer({ subject: 'Acme Supply', needs: 'background', findings: twice, now: NOW });
    expect(a.written.split('https://trade.invalid/a').length - 1).toBe(1);
  });
});

describe('nothing that cleared the bar is dropped before the validator sees it', () => {
  const many = Array.from({ length: RESEARCH_TOP_N + 3 }, (_, i) =>
    finding('trade_press', `fact number ${String(i + 1).padStart(2, '0')}`, `https://trade.invalid/${i}`),
  );

  it('reports at most the cap, so a briefing does not become a directory', () => {
    const a = researchAnswer({ subject: 'Acme Supply', needs: 'background', findings: many, now: NOW });
    expect(many.filter((f) => a.written.includes(`- ${f.claim}`)).length).toBe(RESEARCH_TOP_N);
  });

  it('keeps a focused question to at most three findings rather than the whole sweep', () => {
    const a = researchAnswer({ subject: 'Acme Supply', needs: 'background', findings: many, now: NOW, focused: true });
    expect(a.factualClaims).toHaveLength(3);
    expect(many.filter((f) => a.written.includes(`- ${f.claim}`))).toHaveLength(3);
  });

  it('does not carry the ones it withheld, since on voice the fact list is handed to the model', () => {
    const a = researchAnswer({ subject: 'Acme Supply', needs: 'background', findings: many, now: NOW });
    const carried = many.filter((f) => a.factualClaims.some((c) => c.includes(f.claim)));
    expect(carried).toHaveLength(RESEARCH_TOP_N);
    for (const f of many) {
      expect(a.factualClaims.some((c) => c.includes(f.claim))).toBe(a.written.includes(`- ${f.claim}`));
    }
  });

  // a spec question reports one authority on purpose, so no other claim off the same page rides along where the model could read it
  it('serves one claim for a technical question however many the page carried', () => {
    const page = Array.from({ length: 4 }, (_, i) => finding('manufacturer', `rated ${i + 1} to 52 kV`, 'https://maker.invalid/part'));
    const a = researchAnswer({ subject: 'ER3567-000', needs: 'technical', findings: page, now: NOW });
    expect(a.factualClaims).toHaveLength(1);
  });
});
