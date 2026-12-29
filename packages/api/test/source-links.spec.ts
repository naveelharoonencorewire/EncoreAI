import { describe, expect, it } from 'vitest';
import { attribute, sourceLabel, sourceRow, splitSources } from '@nudge/shared';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { researchAnswer } from '../src/research/research-answer';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';

function finding(tier: SourceTier, url: string, sourceName: string, claim = 'rated to 600 volts'): ResearchFinding {
  return { claim, tier, sourceName, url, publishedAt: null, fetchedAt: new Date().toISOString() };
}

// a source is named by who published it on screen as well as out loud, and the row it sits on has to survive being parsed back

describe('the written answer names the publisher, not the page title', () => {
  it('does not put a document name in the answer', () => {
    // a page title like "(OCHRANA A BEZPECNOST)" must not stand in for the publisher while the spoken half says ABB
    const f = finding('manufacturer', 'https://library.e.abb.com/public/09e5c2b6/Vybero.pdf', 'OCHRANA A BEZPECNOST');
    expect(attribute(f)).toContain('ABB');
    expect(attribute(f)).not.toContain('OCHRANA');
  });

  it('never carries a newline out of a page title', () => {
    const f = finding('manufacturer', 'https://support.industry.siemens.com/x', 'Data sheet\n6EP1434-2BA20\n | Technical Product Deta');
    expect(attribute(f)).not.toContain('\n');
    expect(sourceLabel(f)).toBe('Siemens');
  });
});

describe('a source row keeps the page title and survives being read back', () => {
  it('parses out again whatever the page was called', () => {
    const nasty = [
      finding('manufacturer', 'https://support.industry.siemens.com/x', 'Data sheet\n6EP1434\n | Technical Product Deta'),
      finding('informal', 'https://www.reddit.com/r/x/', 'Re: breaker sizing: what I did | r/electricians'),
      finding('trade_press', 'https://www.packworld.com/a', 'CES 2026: what is new'),
    ];
    for (const f of nasty) {
      const block = ['## x', '- a claim', '', 'Sources:', sourceRow(f)].join('\n');
      const { sources } = splitSources(block);
      expect(sources, f.sourceName).toHaveLength(1);
      expect(sources[0].url).toBe(f.url);
      expect(sources[0].name).not.toContain('\n');
    }
  });

  it('labels a maker link by the maker, since its titles are document names a rep does not recognise', () => {
    // a maker title can be OCHRANA A BEZPECNOST, which is the name of a Czech PDF on ABB's own library
    const f = finding('manufacturer', 'https://library.e.abb.com/public/x.pdf', 'OCHRANA A BEZPECNOST');
    expect(sourceRow(f)).toContain('ABB');
    expect(sourceRow(f)).not.toContain('OCHRANA');
  });

  it('still says what the page is where the title is the only place the publisher appears', () => {
    const f = finding('trade_press', 'https://www.packworld.com/a', 'iAutomation expands in the Southeast');
    expect(sourceRow(f)).toContain('iAutomation expands in the Southeast');
  });

  it('falls back to the publisher when a title leaves nothing behind', () => {
    expect(sourceRow(finding('manufacturer', 'https://example.invalid/a', ':::'))).toContain('Example');
  });
});

describe('only the sources behind the claims that were given', () => {
  it('does not list a page whose claim was never made', () => {
    // a technical question reports one finding, and listing eight sources shows the rep pages for seven claims that were withheld
    const answer = researchAnswer({
      subject: 'Siemens 6EP1434-2BA20',
      needs: 'technical',
      now: new Date(),
      findings: [
        finding('manufacturer', 'https://support.industry.siemens.com/served', 'Siemens', 'rated to 600 volts'),
        finding('distributor', 'https://www.newark.com/other', 'Newark', 'in stock in three days'),
        finding('distributor', 'https://www.mouser.com/other', 'Mouser', 'sold in packs of ten'),
      ],
    });
    const { sources } = splitSources(answer.written);
    expect(sources).toHaveLength(1);
    expect(sources[0].url).toBe('https://support.industry.siemens.com/served');
    expect(answer.factualClaims).toHaveLength(1);
  });

  it('lists one row per page rather than one per claim', () => {
    const answer = researchAnswer({
      subject: 'Mercury Marine',
      needs: 'background',
      now: new Date(),
      findings: [
        finding('trade_press', 'https://www.packworld.com/a', 'Packaging World', 'opened a plant'),
        finding('trade_press', 'https://www.packworld.com/a', 'Packaging World', 'hired a plant manager'),
      ],
    });
    expect(splitSources(answer.written).sources).toHaveLength(1);
  });
});

describe('voice points at the sources rather than reading one out', () => {
  it('tells the model what to do when the rep asks for the link', () => {
    const spoken = buildRealtimeInstructions('en');
    expect(spoken).toContain('Never read a web address out loud.');
    expect(spoken).toContain('on screen under the answer');
  });
});
