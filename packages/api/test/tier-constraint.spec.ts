import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SOURCE_TIERS } from '@nudge/shared';

// the tier a finding is stored under is checked by the database, so a tier added in code and not in the DDL loses every row that uses it

const SQL_DIR = join(__dirname, '..', 'sql');

// the last migration to write the constraint is the one in force, so the check runs against the newest file that mentions it
function liveConstraint(): string {
  const files = readdirSync(SQL_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const carrying = files.filter((f) => readFileSync(join(SQL_DIR, f), 'utf8').includes('CK_Nudge_ResearchFindings_Tier'));
  expect(carrying.length).toBeGreaterThan(0);
  const newest = carrying[carrying.length - 1];
  const body = readFileSync(join(SQL_DIR, newest), 'utf8');
  const m = /CHECK\s*\(Tier IS NULL OR Tier IN\s*\(([^)]*)\)/i.exec(body);
  expect(m, `no tier list found in ${newest}`).not.toBeNull();
  return (m as RegExpExecArray)[1];
}

describe('the database can store every tier the code can produce', () => {
  it('lists all of them in the migration that owns the constraint', () => {
    // a tier added in code and not in the constraint fails every insert under it, logged only as a warning
    const listed = liveConstraint();
    const missing = SOURCE_TIERS.filter((t) => !listed.includes(`'${t}'`));
    expect(missing).toEqual([]);
  });

  it('does not allow a tier the code cannot produce', () => {
    const listed = liveConstraint();
    const quoted = [...listed.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(quoted.filter((t) => !(SOURCE_TIERS as readonly string[]).includes(t))).toEqual([]);
  });
});
