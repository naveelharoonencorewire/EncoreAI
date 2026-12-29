import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// a research finding goes stale on its tier freshness window, so a fixture with a pinned fetch date and no pinned clock expires by itself

const HERE = __dirname;

// a date literal against the field that decides staleness, which is the half of the pair that rots
const PINNED_FETCH = /fetchedAt:\s*['"`]/;

// a test that hands the code its own clock is fine however old its dates are, since both sides move together
const PINNED_CLOCK = /\bnow:\s/;

function testFiles(): string[] {
  return readdirSync(HERE).filter((f) => f.endsWith('.spec.ts'));
}

describe('no test expires on the calendar', () => {
  it('pins the clock wherever it pins a fetch date', () => {
    // a trade press fixture with a pinned fetch date passes one day and fails the next, once thirty days have gone by
    const rotting = testFiles().filter((f) => {
      const body = readFileSync(join(HERE, f), 'utf8');
      return PINNED_FETCH.test(body) && !PINNED_CLOCK.test(body);
    });
    expect(rotting).toEqual([]);
  });
});
