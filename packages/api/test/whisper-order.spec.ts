import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DATA = join(__dirname, '..', 'src', 'data');
// read across the provider and the query modules it delegates to, since no offline test runs a query body
const SOURCE = [
  readFileSync(join(DATA, 'sql-data.provider.ts'), 'utf8'),
  ...readdirSync(join(DATA, 'sql'))
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => readFileSync(join(DATA, 'sql', name), 'utf8')),
].join('\n');

describe('every whisper list sorts by gross profit impact, never by the channel weighting', () => {
  it('orders no query by the weighting', () => {
    expect(SOURCE).not.toMatch(/ORDER BY[^`]*Weighting/);
  });

  it('orders the ranked briefing by gross profit, with their ranking only breaking a tie', () => {
    expect(SOURCE).toMatch(/ORDER BY r\.totgp_impact DESC, r\.Ranking/);
  });

  it('orders a category read by gross profit, with the row id keeping the order stable', () => {
    expect(SOURCE).toMatch(/ORDER BY n\.GoalGrossProfitImpact DESC, n\.Id/);
  });

  it('reads no channel weighting at all, so a channel weighted 0 is neither sorted down nor left out', () => {
    expect(SOURCE).not.toContain('Weighting');
    expect(SOURCE).not.toContain('MainEntSett');
  });
});
