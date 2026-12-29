import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

describe('invoice calendar dates across deployment timezones', () => {
  it.each(['America/New_York', 'UTC', 'Asia/Tokyo'])('preserves ledger dates when the process runs in %s', (timezone) => {
    // a separate process sets TZ before Intl starts, which Windows needs as well
    const result = execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '-e',
        `const { formatDate } = require('./src/data/history-facts.ts');
         process.stdout.write(JSON.stringify([
           formatDate('2025-06-15'),
           formatDate(new Date('2025-01-01T00:00:00Z')),
           formatDate(new Date('2025-12-31T23:00:00Z'))
         ]));`,
      ],
      { cwd: resolve(__dirname, '..'), env: { ...process.env, TZ: timezone }, encoding: 'utf8' },
    );
    expect(JSON.parse(result)).toEqual(['15 Jun 2025', '1 Jan 2025', '31 Dec 2025']);
  });
});
