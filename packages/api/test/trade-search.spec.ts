import { describe, expect, it } from 'vitest';
import {
  INDUSTRY_BASIS,
  INDUSTRY_BRIEF,
  splitBasis,
  splitSources,
  TRADE_FORM_MARKER,
  TRADE_SEARCH_BRIEF,
  TRADE_SOURCES_MAX,
  WEB_RESEARCH_BASIS,
  tradeFigures,
  tradeFormsFrom,
  withBasis,
  withoutCitationMarkup,
  withSources,
  withTradeAside,
} from '@nudge/shared';
import { wholeAnswer } from '../src/research/web-search';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, TradeSearchResult } from '../src/research/research.provider';

// the searched trade answer: what came back from the web, written in the two forms, with the pages listed under it

function searching(result: TradeSearchResult | null): ResearchProvider {
  return {
    look: async () => ({ findings: [], message: null }),
    explain: async () => result,
  };
}

const PROSE = [
  'A warehouse high bay retrofit pays back in about two to four years. ([energy.gov](https://energy.gov/a))',
  'What do they pay per kilowatt hour?',
  TRADE_FORM_MARKER,
  'A reasonable planning range is **two to four years** of simple payback.',
  'Operating hours and the electric rate move it most. ([energy.gov](https://energy.gov/a))',
].join('\n');

const PAGES = [{ name: 'Department of Energy', url: 'https://energy.gov/a' }];

describe('reading what a trade search wrote back', () => {
  it('splits the two forms on the marker', () => {
    const draft = tradeFormsFrom(PROSE);
    expect(draft?.spoken).toContain('two to four years');
    expect(draft?.spoken).not.toContain(TRADE_FORM_MARKER);
    expect(draft?.written).toContain('planning range');
    expect(draft?.written).not.toContain('What do they pay');
  });

  // the marker is the model's to write and it forgets things, and a whole screen read out loud is what the two forms exist to stop
  it('falls back to the front of the page when the model left the marker out', () => {
    const draft = tradeFormsFrom('One. Two. Three. Four. Five. Six.');
    expect(draft?.written).toBe('One. Two. Three. Four. Five. Six.');
    expect(draft?.spoken).toBe('One. Two. Three.');
  });

  it('serves nothing rather than an empty answer', () => {
    expect(tradeFormsFrom('')).toBeNull();
    expect(tradeFormsFrom(`   ${TRADE_FORM_MARKER}   `)).toBeNull();
  });

  // bold is read out as nothing at all, so it comes off whatever is about to be spoken
  it('takes the emphasis off the spoken form', () => {
    const draft = tradeFormsFrom(`**Two to four years.**${TRADE_FORM_MARKER}anything`);
    expect(draft?.spoken).toBe('Two to four years.');
  });

  it('strips the inline citation markup a rep would otherwise hear read out', () => {
    expect(withoutCitationMarkup('Payback is two years ([energy.gov](https://energy.gov/a)) on average.')).toBe(
      'Payback is two years on average.',
    );
    expect(withoutCitationMarkup('It saves ten percent [3] of the bill.')).toBe('It saves ten percent of the bill.');
  });
});

describe('the pages behind a searched trade answer', () => {
  it('lists them where the browser already looks for links', () => {
    const written = withSources(withBasis('The answer.'), PAGES);
    expect(splitSources(written).sources).toEqual(PAGES);
    // the pill has to survive the links being added after it, or the rep loses the one label saying this is not their figures
    expect(splitBasis(splitSources(written).body).basis).toBe(INDUSTRY_BASIS);
  });

  it('lists a page once however many times it was cited', () => {
    const twice = [...PAGES, ...PAGES, { name: 'EPA', url: 'https://epa.gov/b' }];
    expect(splitSources(withSources('x', twice)).sources).toHaveLength(2);
  });

  it('caps the list rather than printing a search results page', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `page ${i}`, url: `https://x.example/${i}` }));
    expect(splitSources(withSources('x', many)).sources).toHaveLength(TRADE_SOURCES_MAX);
  });

  // a row is "- name: url", so a title carrying either separator silently loses the link when it is read back
  it('survives a page title with a colon and a line break in it', () => {
    const awkward = [{ name: '$1,800,000\nSAVED PER DAY: FLEXCO', url: 'https://flexco.example/a' }];
    expect(splitSources(withSources('x', awkward)).sources[0].url).toBe('https://flexco.example/a');
  });

  it('adds nothing at all when the search read no pages', () => {
    expect(withSources('The answer.', [])).toBe('The answer.');
  });

  // asking for JSON returns no citations on a question that returns several as prose
  it('keeps every page the search read, and does not cut the prose at them', () => {
    const found = wholeAnswer([
      {
        type: 'output_text',
        text: 'An uncited sentence. A cited one.',
        annotations: [
          { type: 'url_citation', url: 'https://energy.gov/a', title: 'DOE', start_index: 22, end_index: 33 },
          { type: 'url_citation', url: 'https://energy.gov/a', title: 'DOE', start_index: 22, end_index: 33 },
        ],
      },
    ]);
    expect(found.text).toBe('An uncited sentence. A cited one.');
    expect(found.sources).toEqual([{ name: 'DOE', url: 'https://energy.gov/a' }]);
  });

  it('drops the tracking the search adds to a link and keeps the rest of the address', () => {
    const found = wholeAnswer([
      {
        type: 'output_text',
        text: 'A rate.',
        annotations: [
          {
            type: 'url_citation',
            url: 'https://fed.example/note.htm?trk=article&utm_source=search',
            title: 'Note',
            start_index: 0,
            end_index: 7,
          },
          {
            type: 'url_citation',
            url: 'https://cme.example/copper?cid=1177817&utm_source=search',
            title: 'Copper',
            start_index: 0,
            end_index: 7,
          },
        ],
      },
    ]);
    expect(found.sources.map((s) => s.url)).toEqual(['https://fed.example/note.htm', 'https://cme.example/copper?cid=1177817']);
  });
});

describe('a searched trade answer through the answer service', () => {
  const service = (research: ResearchProvider): AnswerGenerationService => new AnswerGenerationService(new FakeLlmProvider(), research);

  it('serves what the search found, with the pages under it', async () => {
    const said = await service(searching({ text: PROSE, sources: PAGES })).industry('what is the payback on led high bays');
    expect(said.spoken).toContain('two to four years');
    // the markup is stripped before a rep ever hears it
    expect(said.spoken).not.toContain('http');
    expect(splitSources(said.written).sources).toEqual(PAGES);
    // nothing here is one of their figures, so the validator must never be handed a claim from it
    expect(said.factualClaims).toEqual([]);
  });

  it('labels a searched answer as web research and keeps the site beside each claim on screen only', async () => {
    const said = await service(searching({ text: PROSE, sources: PAGES })).industry('what is the payback on led high bays');
    expect(splitBasis(splitSources(said.written).body).basis).toBe(WEB_RESEARCH_BASIS);
    expect(splitSources(said.written).body).toContain('Operating hours and the electric rate move it most. (energy.gov)');
    expect(said.spoken).not.toContain('energy.gov');
    expect(tradeFigures('Rates rose 3% in 2026 (federalreserve.gov). Then 4% (cmegroup.com).')).toEqual([
      'Rates rose 3% in 2026.',
      'Then 4%.',
    ]);
  });

  it('keeps the general label on a search that cited no page', async () => {
    const said = await service(searching({ text: PROSE, sources: [] })).industry('what is the payback on led high bays');
    expect(splitBasis(said.written).basis).toBe(INDUSTRY_BASIS);
  });

  it('answers from the model when nothing was searched', async () => {
    const said = await service(searching(null)).industry('what problems do tire manufacturers face');
    expect(said.written).toContain(INDUSTRY_BASIS);
    expect(splitSources(said.written).sources).toEqual([]);
  });

  // a search that ran and came back unusable must not cost the rep the answer the model could always have written
  it('falls back when the search returned something with no answer in it', async () => {
    const said = await service(searching({ text: '   ', sources: PAGES })).industry('what problems do tire manufacturers face');
    expect(said.written).toContain(INDUSTRY_BASIS);
  });
});

describe('a trade half beside their own figures', () => {
  // the basis line sits between the body and the links, so splitting on it alone drops every page the trade half read
  it('carries the pages the trade half read into the answer it is appended to', () => {
    const trade = withSources(withBasis('Plants of this kind run on compressed air.'), PAGES);
    const joined = withTradeAside('## Acme\n- They bought 12,000 dollars last month', trade);
    expect(joined).toContain('Plants of this kind run on compressed air.');
    expect(splitSources(joined).sources).toEqual(PAGES);
    // the pill belongs to a whole answer and this one is mostly their figures, so it must not travel with the aside
    expect(joined).not.toContain(INDUSTRY_BASIS);
  });

  it('adds the trade pages to a sources block the answer already had', () => {
    const host = ['## Acme', 'Sources:', '- Trade press: https://press.example/a'].join('\n');
    const trade = withSources(withBasis('A trade note.'), PAGES);
    expect(splitSources(withTradeAside(host, trade)).sources).toHaveLength(2);
  });
});

describe('the two briefs', () => {
  it('asks the searched one for the marker and the unsearched one for JSON', () => {
    expect(TRADE_SEARCH_BRIEF).toContain(TRADE_FORM_MARKER);
    expect(TRADE_SEARCH_BRIEF).not.toContain('strict JSON');
    expect(INDUSTRY_BRIEF).toContain('strict JSON');
    expect(INDUSTRY_BRIEF).not.toContain(TRADE_FORM_MARKER);
  });

  // the line stops being true the moment a page is opened, which is the whole reason there are two briefs
  it('only claims the answer was never looked up on the brief where that is still true', () => {
    expect(INDUSTRY_BRIEF).toContain('your own knowledge and not their sales records');
    expect(TRADE_SEARCH_BRIEF).not.toContain('your own knowledge');
    expect(TRADE_SEARCH_BRIEF).toContain('Search the web');
  });

  // the rule that keeps this regime honest, and it has to survive on both sides
  it('forbids naming one of their customers whichever way the answer was arrived at', () => {
    for (const brief of [INDUSTRY_BRIEF, TRADE_SEARCH_BRIEF]) {
      expect(brief).toContain('never name one of their customers');
      expect(brief).toContain('never present it as their data');
    }
  });

  // otherwise the same label is read back turn after turn, and the pill beside the answer says it already
  it('tells both briefs to leave the labelling to the pill', () => {
    for (const brief of [INDUSTRY_BRIEF, TRADE_SEARCH_BRIEF]) {
      expect(brief).toContain('Do not label the answer or disclaim it');
      expect(brief).not.toContain('Say once in each form');
    }
  });
});
