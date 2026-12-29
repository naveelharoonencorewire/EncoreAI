import { describe, expect, it } from 'vitest';
import { rankPrefixes } from '../tools/reference-data/manufacturers';
import type { VoteRow } from '../tools/reference-data/manufacturers';

const SALES = new Map<string, number>([
  ['IVS', 1000],
  ['SQD', 1000],
  ['ABB', 500],
]);

function shuffled<T>(rows: readonly T[], seed: number): T[] {
  const out = [...rows];
  // a fixed walk in place of Math.random, so a failure names the order that produced it
  for (let i = out.length - 1; i > 0; i--) {
    const j = (i * 7 + seed * 13) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

describe('the same rows rank the same way whatever order they arrive in', () => {
  it('does not lose a website to a record that names none', () => {
    // a prefix flips between a website and null across runs when the tie is broken by whichever row comes back first
    const rows: VoteRow[] = [
      { prefix: 'IVS', name: 'Schneider Electric', site: null, n: 4 },
      { prefix: 'IVS', name: 'Schneider Electric', site: 'https://www.se.com/', n: 4 },
    ];
    for (const seed of [0, 1, 2, 3]) {
      const ranked = rankPrefixes(shuffled(rows, seed), SALES);
      expect(ranked[0].domain).toBe('se.com');
    }
  });

  it('takes the website off the record with the most matches behind it', () => {
    const rows: VoteRow[] = [
      { prefix: 'SQD', name: 'Schneider Electric', site: 'https://www.schneider-electric.co.uk/', n: 2 },
      { prefix: 'SQD', name: 'Schneider Electric', site: 'https://www.se.com/', n: 90 },
    ];
    for (const seed of [0, 1, 2]) {
      expect(rankPrefixes(shuffled(rows, seed), SALES)[0].domain).toBe('se.com');
    }
  });

  it('breaks a tie between two makers on the name rather than on the row order', () => {
    const rows: VoteRow[] = [
      { prefix: 'ABB', name: 'Zebra Controls', site: 'https://zebra.invalid/', n: 5 },
      { prefix: 'ABB', name: 'Acme Controls', site: 'https://acme.invalid/', n: 5 },
    ];
    for (const seed of [0, 1, 2, 3, 4]) {
      const ranked = rankPrefixes(shuffled(rows, seed), SALES);
      expect(ranked[0].manufacturer).toBe('Acme Controls');
      expect(ranked[0].runnerUp).toBe('Zebra Controls');
    }
  });

  it('orders two prefixes worth the same amount the same way every time', () => {
    const rows: VoteRow[] = [
      { prefix: 'SQD', name: 'Schneider Electric', site: 'https://www.se.com/', n: 10 },
      { prefix: 'IVS', name: 'Schneider Electric', site: 'https://www.se.com/', n: 10 },
    ];
    for (const seed of [0, 1, 2, 3]) {
      expect(rankPrefixes(shuffled(rows, seed), SALES).map((x) => x.prefix)).toEqual(['IVS', 'SQD']);
    }
  });

  it('rolls a regional arm up into the parent brand rather than counting it separately', () => {
    const rows: VoteRow[] = [
      { prefix: 'SQD', name: 'Schneider Electric - SB', site: 'https://www.se.com/', n: 40 },
      { prefix: 'SQD', name: 'Schneider Electric', site: 'https://www.se.com/', n: 50 },
      { prefix: 'SQD', name: 'Siemens', site: 'https://siemens.com/', n: 1 },
    ];
    const top = rankPrefixes(rows, SALES)[0];
    expect(top.manufacturer).toBe('Schneider Electric');
    expect(top.matches).toBe(90);
    expect(top.share).toBeGreaterThan(98);
  });

  it('refuses a placeholder name, which is not a brand anybody can be told', () => {
    const rows: VoteRow[] = [
      { prefix: 'IVS', name: 'IDEA Volumetrics Manufacturer', site: 'https://idea4industry.com/', n: 99 },
      { prefix: 'IVS', name: 'Schneider Electric', site: 'https://www.se.com/', n: 3 },
    ];
    const top = rankPrefixes(rows, SALES)[0];
    expect(top.manufacturer).toBe('Schneider Electric');
    expect(top.share).toBe(100);
  });
});
