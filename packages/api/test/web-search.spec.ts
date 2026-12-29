import { describe, it, expect } from 'vitest';
import { spokenAttribution, sourceLabel } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import { researchAnswer } from '../src/research/research-answer';
import { admissible } from '../src/research/research.provider';
import { findingsFrom, searchPrompt, tidyClaim, tierOf } from '../src/research/web-search';
import type { UrlCitation } from '../src/research/web-search';

const AT = '2026-08-04T00:00:00.000Z';

function cite(url: string, start: number, end: number, title?: string): UrlCitation {
  return { type: 'url_citation', url, start_index: start, end_index: end, title };
}

describe('a searched answer becomes findings, or it becomes nothing', () => {
  it('pairs each claim with the source sitting at the end of it', () => {
    const text = 'They opened a plant in Dearborn. ([nasdaq.com](https://nasdaq.com/a))';
    const found = findingsFrom(text, [cite('https://nasdaq.com/a', 32, 68, 'Nasdaq')], AT);
    expect(found).toHaveLength(1);
    expect(found[0].claim).toBe('They opened a plant in Dearborn.');
    expect(found[0].url).toBe('https://nasdaq.com/a');
    expect(found[0].sourceName).toBe('Nasdaq');
  });

  it('keeps the inline citation markup out of what gets said', () => {
    expect(tidyClaim('They grew . ([a.com](https://a.com/x)) and hired')).toBe('They grew. and hired');
  });

  it('never invents a publication date, since the search does not give one', () => {
    const found = findingsFrom('A claim. ([a.com](https://a.com/x))', [cite('https://a.com/x', 9, 34)], AT);
    expect(found[0].publishedAt).toBeNull();
    expect(found[0].fetchedAt).toBe(AT);
  });

  it('drops a citation with no claim in front of it', () => {
    const found = findingsFrom('([a.com](https://a.com/x))', [cite('https://a.com/x', 0, 26)], AT);
    expect(found).toEqual([]);
  });

  it('returns nothing when the search cited nothing, so silence is never dressed as a finding', () => {
    expect(findingsFrom('I could not confirm anything about that company.', [], AT)).toEqual([]);
  });
});

describe('what an unknown domain is allowed to carry', () => {
  it('reads an unknown domain as trade press', () => {
    expect(tierOf('https://www.nasdaq.com/press-release/x', [])).toBe('unknown');
  });

  it('still recognises the manufacturer being researched, and only that one', () => {
    expect(tierOf('https://www.se.com/datasheet', ['se.com'])).toBe('manufacturer');
    expect(tierOf('https://someblog.example/breakers', ['se.com'])).toBe('unknown');
  });

  it('lets it answer background and people, which is what news and who-works-there are', () => {
    const f = findingsFrom('They opened a plant. ([n.com](https://n.com/a))', [cite('https://n.com/a', 21, 46)], AT);
    expect(admissible(f, 'background')).toHaveLength(1);
    expect(admissible(f, 'people')).toHaveLength(1);
  });

  it('never lets it carry a technical or an availability claim', () => {
    const f = findingsFrom('It is rated 65 kA. ([n.com](https://n.com/a))', [cite('https://n.com/a', 19, 44)], AT);
    expect(admissible(f, 'technical')).toEqual([]);
    expect(admissible(f, 'availability')).toEqual([]);
  });
});

describe('the search is told the things that would embarrass the product', () => {
  it('says companies share names and to report nothing rather than the wrong one', () => {
    const p = searchPrompt('I-AUTOMATION', 'background', null);
    expect(p).toContain('Companies share names');
    expect(p).toContain('report nothing');
  });

  it('narrows to the site when the rep named one', () => {
    expect(searchPrompt('Ford', 'people', 'Dearborn')).toContain('Dearborn');
  });

  it('never asks whether the line can be supplied, which their own records decide', () => {
    expect(searchPrompt('Square D', 'technical', null)).toContain(
      'never say whether a product can be supplied'.toLowerCase().replace('never', 'Never'),
    );
  });
});

describe('what a rep hears is a name, never a headline or a link', () => {
  const finding = (sourceName: string, url: string): ResearchFinding => ({
    claim: 'They opened a plant in Dearborn.',
    tier: 'trade_press',
    sourceName,
    url,
    publishedAt: null,
    fetchedAt: AT,
  });

  it('takes the publisher off the end of a headline', () => {
    expect(sourceLabel(finding('iAutomation Expands Operations in the Southeast | Packaging World', 'https://www.packworld.com/a'))).toBe(
      'Packaging World',
    );
  });

  it('falls back to the site when the headline carries no publisher', () => {
    expect(
      sourceLabel(finding('Rockwell Automation launches new manufacturing execution platform', 'https://www.streetinsider.com/a')),
    ).toBe('streetinsider.com');
  });

  it('says according to and nothing more', () => {
    const spoken = spokenAttribution(finding('A story | Packaging World', 'https://www.packworld.com/a'));
    expect(spoken).toBe('They opened a plant in Dearborn. According to Packaging World.');
  });

  it('never speaks a link or a headline, however long the title is', () => {
    const answer = researchAnswer({
      subject: 'iAutomation',
      needs: 'background',
      findings: [
        finding('iAutomation Expands Operations in the Southeast, opening a facility | Packaging World', 'https://www.packworld.com/a'),
      ],
      now: new Date(AT),
    });
    expect(answer.spoken).toContain('According to Packaging World.');
    expect(answer.spoken).not.toContain('https://');
    expect(answer.spoken).not.toContain('|');
    expect(answer.spoken).not.toContain('Expands Operations');
    // the written form still carries the full title and the link, which is where a citation belongs
    expect(answer.written).toContain('https://www.packworld.com/a');
  });
});
