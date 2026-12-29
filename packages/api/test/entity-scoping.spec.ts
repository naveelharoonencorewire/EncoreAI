import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type sql from 'mssql';
import { runPortfolio } from '../src/data/sql/portfolio-sql';
import type { SqlPortfolioView } from '../src/data/sql/portfolio-sql';

const DATA = join(__dirname, '..', 'src', 'data');
// the query bodies live in data/sql and take a request factory from the provider, so the provider and every module are read as one source
const MODULE_FILES = readdirSync(join(DATA, 'sql'))
  .filter((name) => name.endsWith('.ts'))
  .sort()
  .map((name) => join(DATA, 'sql', name));
const MODULES = MODULE_FILES.map((path) => readFileSync(path, 'utf8')).join('\n');
// an unscoped query does not error, it answers a rep with another company's account and looks like it worked
const SOURCE = [readFileSync(join(DATA, 'sql-data.provider.ts'), 'utf8'), MODULES].join('\n');

// every WHERE clause through to its end, across the file
function whereClauses(src: string): string[] {
  return src.match(/WHERE [\s\S]*?(?=`|ORDER BY|GROUP BY|\n\s*\)|$)/g) ?? [];
}

describe('entity scoping in SqlDataProvider', () => {
  it('binds the entity on every request through one helper', () => {
    // matches .request() wherever it appears, a check that assumes one line passes while multiline sites go unscoped
    const all = SOURCE.match(/\.request\(\)/g) ?? [];
    expect(all).toHaveLength(1); // the one inside scoped() itself
    expect(SOURCE).toContain('private scoped(pool: sql.ConnectionPool');
    expect(SOURCE).toContain("input('entityId', sql.Int, this.cfg.entityId)");
  });

  it('has no request built directly off the pool outside the helper', () => {
    // the same check from the other direction, tolerant of line breaks and whitespace so a reformat cannot reopen the hole
    const direct = SOURCE.match(/pool\s*\.\s*request\s*\(\)/g) ?? [];
    expect(direct).toHaveLength(1);
  });

  it('reads the query modules, so an emptied or moved folder cannot pass silently', () => {
    expect(MODULE_FILES.length).toBeGreaterThan(0);
  });

  // a module that reached round the factory to a pool of its own would bind no entity, so none may name a request or a pool
  it('makes no request and holds no pool in any query module', () => {
    for (const path of MODULE_FILES) {
      const text = readFileSync(path, 'utf8');
      expect(text, path).not.toMatch(/\.request\s*\(/);
      expect(text, path).not.toContain('ConnectionPool');
    }
  });

  it('has no WHERE clause that omits the entity', () => {
    const missing = whereClauses(SOURCE).filter((w) => !w.includes('entityId'));
    expect(missing).toEqual([]);
  });

  // a request built through the driver's constructor passes every check above, since none of them looks for one
  it('builds no request through the driver constructor, which is the other way round the helper', () => {
    expect(SOURCE).not.toMatch(/new\s+sql\.Request\s*\(/);
  });

  // a query with no WHERE at all is invisible to the WHERE check, so every query text is held to naming the entity
  it('names the entity in every query text, whether or not it has a WHERE', () => {
    const queries = [...SOURCE.matchAll(/\.query(?:<[^(]*>)?\(\s*(?:\/\/[^\n]*\n\s*)*(`[\s\S]*?`|'[^']*'|"[^"]*")/g)].map((m) => m[1]);
    expect(queries.length).toBeGreaterThan(30);
    // the liveness ping reads no table, and is the one text allowed to carry no entity
    const unscoped = queries.filter((q) => !q.includes('@entityId') && !q.includes('SELECT 1 AS ok'));
    expect(unscoped).toEqual([]);
  });

  // a query handed a built text goes unread by the check above, so each one is named here with where its text is checked, and a new one fails until it is
  it('reads every query text it is handed, apart from the built ones named here', () => {
    const BUILT: Record<string, number> = {
      // the retry runs again the text the first attempt was given
      'sql-data.provider.ts': 1,
      // the ladder texts are template literals in the same module, read by the WHERE check
      'period-reads.ts': 2,
      // every view's text is built and checked below
      'portfolio-sql.ts': 1,
    };
    const built: Record<string, number> = {};
    for (const path of [join(DATA, 'sql-data.provider.ts'), ...MODULE_FILES]) {
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(/\.query(?:<[^(]*>)?\(/g)) {
        if (/^\s*(?:\/\/[^\n]*\n\s*)*[`'"]/.test(text.slice(m.index + m[0].length))) continue;
        const name = path.split(/[\\/]/).pop() ?? path;
        built[name] = (built[name] ?? 0) + 1;
      }
    }
    expect(built).toEqual(BUILT);
  });

  it('names the entity in the text of every whole-book view', async () => {
    // keyed on the type, so the typecheck fails until a new view is listed here too
    const VIEWS: Record<SqlPortfolioView, true> = {
      declines: true,
      opportunity: true,
      type_mix: true,
      group_leaders: true,
      top_items: true,
      group_gap: true,
      margin_down: true,
      returns: true,
      stopped: true,
      largest: true,
      largest_gp: true,
      smallest: true,
      assignments: true,
      group_items: true,
    };
    for (const view of Object.keys(VIEWS) as SqlPortfolioView[]) {
      let sent = '';
      const req = { query: async (text: string) => ((sent = text), { recordset: [] }) } as unknown as sql.Request;
      await runPortfolio(req, view, '@p0', 5);
      expect(sent, view).toContain('@entityId');
    }
  });

  it('scopes the as-of date, which has one row per entity', () => {
    // a bare SELECT TOP 1 here would return the right entity's date only by the order the rows happen to come back in
    expect(SOURCE).toContain('FROM dbo.SrcMaxDate WHERE entity_id = @entityId');
    expect(SOURCE).not.toMatch(/FROM dbo\.SrcMaxDate'/);
  });

  it('scopes customer name resolution, the query that can cross tenants', () => {
    expect(SOURCE).toMatch(/FROM dbo\.MainCustLst\s+WHERE entity_id = @entityId/);
  });

  it('requires an entity id in the config type', () => {
    expect(SOURCE).toMatch(/entityId: number;/);
  });
});

describe('app wiring', () => {
  const MODULE = readFileSync(join(__dirname, '..', 'src', 'app.module.ts'), 'utf8');

  it('refuses to start with SQL credentials but no entity', () => {
    // defaulting is the dangerous choice, it would silently read whichever distributor the default happened to name
    expect(MODULE).toContain('NUDGE_SQL_ENTITY must be set');
    expect(MODULE).toMatch(/throw new Error\(/);
  });

  it('stamps written rows with the entity being read', () => {
    expect(MODULE).toContain('tenantId: process.env.NUDGE_SQL_ENTITY');
  });
});
