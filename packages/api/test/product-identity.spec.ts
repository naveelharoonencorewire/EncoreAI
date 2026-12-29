import { describe, expect, it } from 'vitest';
import { catalogNumberOf, manufacturerOf, NOT_A_PRODUCT, productSubject } from '@nudge/shared';
import { searchPrompt } from '../src/research/web-search';
import { toPortfolioEntry } from '../src/data/portfolio-facts';

// their item codes are not catalog numbers, so a product search under one looks for a code no manufacturer publishes

describe('one of their codes is read into the words of the maker', () => {
  it('names the manufacturer and hands over the number they publish', () => {
    const p = productSubject('SQD-QO120');
    expect(p?.manufacturer).toBe(manufacturerOf('SQD-QO120')?.manufacturer);
    expect(p?.searchFor).toContain(catalogNumberOf('SQD-QO120') ?? 'NOTHING');
    expect(p?.searchFor).not.toBe('SQD-QO120');
    expect(p?.searchFor).toBe('Schneider Electric QO120');
    expect(p?.isCategory).toBe(false);
  });

  it('says nothing at all for a prefix that is not in the shipped map', () => {
    // naming a manufacturer that cannot be evidenced is inventing a source, so an unmapped prefix changes nothing
    expect(productSubject('ZZQQ-1234')).toBeNull();
  });

  it('leaves a company name alone', () => {
    expect(productSubject('Mercury Marine')).toBeNull();
    expect(productSubject('Therma-Tron-X')).toBeNull();
  });

  it('marks a line with no catalog number as a category', () => {
    const codes = ['SQD-ASSORTED', 'SQD-BREAKERS'];
    for (const c of codes) {
      const p = productSubject(c);
      if (p) expect(p.isCategory, c).toBe(true);
    }
  });
});

describe('the search starts from the right company', () => {
  it('names the manufacturer when their code resolved to one', () => {
    const prompt = searchPrompt('Schneider Electric QO120', 'technical', null, 'Schneider Electric');
    expect(prompt).toContain("Start from Schneider Electric's own documentation");
  });

  it('names the company and never a domain, since four rows carry a site from an old acquisition', () => {
    // ABB in the shipped map still resolves to a GE site, so steering a search by domain would send it to the wrong company
    const prompt = searchPrompt('ABB S203M-C25', 'technical', null, 'ABB');
    expect(prompt).toContain('ABB');
    expect(prompt).not.toContain('geconsumerandindustrial');
    expect(prompt).not.toContain('.com,');
  });

  it('says nothing about a maker when nothing resolved', () => {
    expect(searchPrompt('Mercury Marine', 'background', null, null)).not.toContain('Start from');
  });
});

describe('a category line is answered rather than searched for', () => {
  it('has wording that says why', () => {
    expect(NOT_A_PRODUCT).toContain('category rather than a single product');
  });
});

describe('a whole-book item list is said the way a rep would say it', () => {
  it('reads their code as the maker and the number', () => {
    // a raw code like "SIEM-A6X30175050 (N)" is never spoken, since reps do not read SKU codes out
    const e = toPortfolioEntry(
      {
        name: 'SIEM-A6X30175050                (N)',
        rank: 1,
        currentSales: 504_390,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: 1,
      },
      'top_items',
    );
    expect(e.name).toBe('Siemens A6X30175050');
  });

  it('leaves a description alone when the feed carried one', () => {
    const e = toPortfolioEntry(
      { name: 'Circuit breaker, 3 pole', rank: 1, currentSales: 100, previousSales: null, change: null, opportunity: null, accounts: 1 },
      'top_items',
    );
    expect(e.name).toBe('Circuit breaker, 3 pole');
  });

  it('leaves an account name alone on every other reading', () => {
    const e = toPortfolioEntry(
      { name: 'AMADA MARVEL INC', rank: 1, currentSales: 785_089, previousSales: null, change: null, opportunity: null, accounts: null },
      'largest',
    );
    expect(e.name).toBe('AMADA MARVEL INC');
  });
});
