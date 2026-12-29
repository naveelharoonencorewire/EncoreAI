import { describe, it, expect } from 'vitest';
import { asksForRanked, rankedCount } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the top opportunities are neither a total nor a category feed, and their ranking is what holds them ordered

describe('the top opportunities are their ranking', () => {
  it('reads the ways a rep asks for them', () => {
    for (const said of [
      'what are the top opportunities',
      'what are the top 3 opportunities',
      'top 5 opportunities for Hidalgo Innovations',
      'their biggest opportunities',
      'what are the main opportunities here',
    ]) {
      expect(asksForRanked(said), said).toBe(true);
    }
  });

  // naming the category keeps the feed for that category, which is the answer their own whispers give
  it('leaves a category the rep named alone', () => {
    for (const said of [
      'what are their revenue opportunities',
      'where is their biggest sales opportunity',
      'what pricing opportunities do they have',
      'show me the revenue whispers',
    ]) {
      expect(asksForRanked(said), said).toBe(false);
    }
  });

  // asking what they add up to is a different question and their own tool sums it
  it('leaves a total alone', () => {
    for (const said of ['what do all their opportunities add up to', 'total potential revenue', 'how much is it all worth']) {
      expect(asksForRanked(said), said).toBe(false);
    }
  });

  it('still reads the things to raise, which is the same ranking', () => {
    expect(asksForRanked('what are the top 5 things I should speak to them about')).toBe(true);
    expect(asksForRanked('brief me on Hidalgo Innovations')).toBe(false);
  });
});

// a word between the count and the opportunities once left this to the total, which answered with three sums instead of three opportunities
describe('the largest opportunities, however many are asked for', () => {
  it.each([
    'What are the other top three largest opportunities?',
    'what are the three largest opportunities',
    'top 3 biggest opportunities for Williams Collective',
    'their two biggest opportunities',
  ])('reads "%s" as their ranking', (said) => {
    expect(asksForRanked(said)).toBe(true);
  });

  it('keeps the count the rep said', () => {
    expect(rankedCount('What are the other top three largest opportunities?')).toBe(3);
    expect(rankedCount('what are the three largest opportunities')).toBe(3);
  });

  it('still leaves a total alone', () => {
    expect(asksForRanked('what do the three largest opportunities add up to')).toBe(false);
  });

  class ReadsATotal extends FakeLlmProvider {
    override async classify(input: ClassifyInput): Promise<Classification> {
      const c = await super.classify(input);
      return { ...c, intent: 'opportunity_total', requiresClarification: false, missingRequiredFields: [] };
    }
  }

  it('serves the ranked briefing when the model reads it as the total', async () => {
    const r = await pipeline({ llm: new ReadsATotal() }).run(
      's1',
      scopeFromToken('dana'),
      'What are the top three largest opportunities for Williams Collective?',
      'c1',
    );
    expect(r.tool).toBe('GetCustomerBriefing');
    expect(r.outcome).toBe('answered');
  });
});
