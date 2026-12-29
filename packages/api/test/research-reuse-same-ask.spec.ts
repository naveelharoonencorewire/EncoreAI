import { describe, expect, it } from 'vitest';
import type { ResearchFinding } from '@nudge/shared';
import { reusable, sameQuestion } from '../src/research/research-store';
import { RememberedResearchProvider } from '../src/research/remembered-research.provider';
import type { ResearchStore } from '../src/research/research-store';
import type { ResearchProvider, ResearchRequest } from '../src/research/research.provider';

// a held finding answers only the question it was found for, since one about the next property along is read out as if it were this one

const NOW = new Date('2026-10-26T12:00:00.000Z');
const SUBJECT = 'Siemens Q120';

const finding: ResearchFinding = {
  claim: 'The Siemens Q120 accepts 24 V DC input.',
  tier: 'manufacturer',
  sourceName: 'Siemens',
  url: 'https://www.siemens.com/q120',
  publishedAt: null,
  fetchedAt: NOW.toISOString(),
};

describe('a different spec of the same product is a different question', () => {
  it.each([
    ['what is the maximum voltage rating of the Siemens Q120', 'what is the maximum current rating of the Siemens Q120'],
    ['what is the operating temperature range of the Siemens Q120', 'what is the operating voltage range of the Siemens Q120'],
    ['does the Siemens Q120 support 24V input', 'does the Siemens Q120 support 120V input'],
    ['is the Siemens Q120 rated for outdoor use', 'is the Siemens Q120 not rated for outdoor use'],
    ['what IP rating does the Siemens Q120 have', 'what NEMA rating does the Siemens Q120 have'],
  ])('holds %s apart from %s', (held, asked) => {
    expect(sameQuestion(asked, held, SUBJECT)).toBe(false);
    expect(sameQuestion(held, asked, SUBJECT)).toBe(false);
  });

  it.each([
    ['what voltage is the Siemens Q120 rated for', 'what is the rated voltage of the Siemens Q120'],
    ['what is the max voltage of the Siemens Q120', 'what is the maximum voltage of the Siemens Q120'],
    ['what is the voltage rating of the Siemens Q120', 'Siemens Q120 voltage ratings'],
  ])('still reads %s as %s', (held, asked) => {
    expect(sameQuestion(asked, held, SUBJECT)).toBe(true);
  });

  it('searches again rather than answer 120 V with the 24 V finding', async () => {
    const held = [{ finding, question: 'does the Siemens Q120 support 24V input', subject: SUBJECT }];
    expect(reusable(held, 'does the Siemens Q120 support 120V input', SUBJECT, NOW)).toEqual([]);
    expect(reusable(held, 'does the Siemens Q120 support 24V input', SUBJECT, NOW)).toEqual([finding]);
    let searched = 0;
    const store: ResearchStore = { recent: async () => held };
    const web: ResearchProvider = {
      look: async () => {
        searched += 1;
        return { findings: [], message: null };
      },
      explain: async () => null,
    };
    const provider = new RememberedResearchProvider(store, web, () => NOW, new Date(NOW.getTime() - 60_000));
    const req: ResearchRequest = { question: 'does the Siemens Q120 support 120V input', subject: SUBJECT, needs: 'technical', site: null };
    expect((await provider.look(req)).reused).toBeUndefined();
    expect(searched).toBe(1);
  });
});
