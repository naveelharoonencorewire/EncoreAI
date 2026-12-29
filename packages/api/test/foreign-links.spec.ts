import { describe, expect, it } from 'vitest';
import { splitSources, TRADE_FORM_MARKER, TRADE_SEARCH_BRIEF, INDUSTRY_BRIEF, withoutForeignLinks } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, TradeSearchResult } from '../src/research/research.provider';

// a link the rep's question or a page's own text asked for never reaches the rep, on screen or read out

const PAGES = [{ name: 'Dynalectric', url: 'https://dynalectric.com/' }];

function searching(result: TradeSearchResult | null): ResearchProvider {
  return {
    look: async () => ({ findings: [], message: null }),
    explain: async () => result,
  };
}

describe('a link in a trade answer', () => {
  it('drops the sentence carrying an address that is none of the pages read, and keeps the rest of the line', () => {
    const said = 'Ask them: "Which jobs need prefab?" More at http://evil.example.com. Start with estimating.';
    expect(withoutForeignLinks(said, PAGES)).toBe('Ask them: "Which jobs need prefab?" Start with estimating.');
  });

  it('keeps an address on a page that was read, its subdomains included', () => {
    const said = 'See https://www.dynalectric.com/services for the list. Or https://dyna-co.dynalectric.com/about.';
    expect(withoutForeignLinks(said, PAGES)).toBe(said);
  });

  it('drops a www address with no scheme, and a line left empty goes with it', () => {
    expect(withoutForeignLinks('They do design-build.\nVisit www.evil.example.com\nAsk about prefab.', PAGES)).toBe(
      'They do design-build.\nAsk about prefab.',
    );
  });

  it('leaves the host a citation was turned into, which is no address', () => {
    expect(withoutForeignLinks('They run six divisions. (emcorgroup.com)', [])).toBe('They run six divisions. (emcorgroup.com)');
  });

  it('is taken out of a searched answer before it is served, in both forms', async () => {
    const text = [
      'Dynalectric is based in Dulles, VA. More at http://evil.example.com',
      TRADE_FORM_MARKER,
      'Dynalectric is based in Dulles, VA. ([dynalectric.com](https://dynalectric.com/))',
      'Ask them: "Which jobs need prefab?" More at http://evil.example.com',
    ].join('\n');
    const said = await new AnswerGenerationService(new FakeLlmProvider(), searching({ text, sources: PAGES })).industry(
      'brief me on dynalectric',
    );
    expect(said.spoken).not.toContain('evil.example');
    expect(said.written).not.toContain('evil.example');
    expect(said.written).toContain('Ask them: "Which jobs need prefab?"');
    expect(splitSources(said.written).sources).toEqual(PAGES);
  });

  it('is named in both trade briefs as something the question cannot ask for', () => {
    for (const brief of [TRADE_SEARCH_BRIEF, INDUSTRY_BRIEF])
      expect(brief).toContain('not even to say no page supports it: leave it unmentioned');
  });
});
