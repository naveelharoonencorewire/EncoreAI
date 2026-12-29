import { describe, it, expect } from 'vitest';
import { splitSources } from '@nudge/shared';
import { researchAnswer } from '../src/research/research-answer';
import type { ResearchFinding } from '@nudge/shared';

// the pill parses what the research answer writes, so the two are tested against each other, with no fixture between them
const finding = (over: Partial<ResearchFinding> = {}): ResearchFinding => ({
  claim: 'rated to 600 volts',
  tier: 'manufacturer',
  sourceName: 'Example Electric technical library',
  url: 'https://example.invalid/datasheet',
  publishedAt: '2026-01-01',
  fetchedAt: '2026-08-03T00:00:00.000Z',
  ...over,
});

describe('the sources come out of a real research answer', () => {
  const written = researchAnswer({
    subject: 'a breaker',
    needs: 'technical',
    findings: [finding()],
    now: new Date('2026-08-04T00:00:00.000Z'),
  }).written;

  it('finds the source the answer wrote', () => {
    // a maker link is labelled by the maker, since its page titles are document names such as a Czech PDF's
    const { sources } = splitSources(written);
    expect(sources).toHaveLength(1);
    expect(sources[0].name).toBe('Example');
    expect(sources[0].url).toBe('https://example.invalid/datasheet');
  });

  it('takes the whole source block out of what is displayed as the answer', () => {
    const { body } = splitSources(written);
    expect(body).not.toContain('http');
    expect(body).not.toContain('Sources:');
    expect(body).toContain('rated to 600 volts');
  });
});

describe('an ordinary answer is untouched', () => {
  it('leaves text with no sources exactly as it was', () => {
    const plain = '## Williams Collective\n- Total orders: 486\n\n**Why it matters:** something';
    const { body, sources } = splitSources(plain);
    expect(body).toBe(plain);
    expect(sources).toEqual([]);
  });
});

describe('only a real web link ever becomes clickable', () => {
  it('drops anything that is not http or https', () => {
    const nasty = [
      '## x',
      '',
      'Sources:',
      '- A script: javascript:alert(1)',
      '- A file: file:///c:/secret.txt',
      '- Data: data:text/html;base64,PHNjcmlwdD4=',
      '- Real one: https://example.invalid/page',
    ].join('\n');
    const { sources } = splitSources(nasty);
    expect(sources).toHaveLength(1);
    expect(sources[0].url).toBe('https://example.invalid/page');
  });
});
