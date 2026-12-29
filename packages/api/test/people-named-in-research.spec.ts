import { describe, it, expect } from 'vitest';
import { PEOPLE_NAMED_RULE, TRADE_SEARCH_BRIEF } from '@nudge/shared';
import { searchPrompt } from '../src/research/web-search';

// a private person found only in permits or a directory under a company's name is never put in an answer

describe('who research may name', () => {
  it('allows the company pages and a professional profile, and rules out permits and directories', () => {
    expect(PEOPLE_NAMED_RULE).toMatch(/company's own website/);
    expect(PEOPLE_NAMED_RULE).toMatch(/LinkedIn/);
    expect(PEOPLE_NAMED_RULE).toMatch(/permit/);
    expect(PEOPLE_NAMED_RULE).toMatch(/Manta/);
  });

  it('is in the trade search brief', () => {
    expect(TRADE_SEARCH_BRIEF).toContain(PEOPLE_NAMED_RULE);
  });

  it.each(['people', 'background'] as const)('is in the %s lookup', (needs) => {
    expect(searchPrompt('Shelton Enterprises', needs, null)).toContain(PEOPLE_NAMED_RULE);
  });
});
