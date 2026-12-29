import { describe, expect, it } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { outsideTheirBook } from '../src/pipeline/in-their-book';
import type { PipelineDeps } from '../src/pipeline/turn-context';

// a branch typed bare with its town and state is one of their accounts, never a company to profile from the web

const scope = scopeFromToken('dana');

function deps(status: 'resolved' | 'ambiguous' | 'none' | 'no_figures', seen: string[] = []): PipelineDeps {
  const many = Array.from({ length: 23 }, (_, i) => ({ custId: i, name: `EASTSIDE ELEC SPLY BR-${i}`, label: 'SOLA SOUTHEAST' }));
  return {
    resolver: {
      resolve: async (name: string) => {
        seen.push(name);
        return status === 'resolved'
          ? { status, customer: { custId: 1, name } }
          : status === 'ambiguous'
            ? { status, candidates: many.slice(0, 5), totalMatches: many.length }
            : { status };
      },
    },
    tools: { distributorName: async () => 'Acme Distribution', entityGroupNames: async () => ['Lighting', 'Wire'] },
  } as unknown as PipelineDeps;
}

describe('a name read as outside the book', () => {
  it('looks up a name of seven words or more whole, and finds it theirs', async () => {
    const seen: string[] = [];
    expect(await outsideTheirBook(deps('resolved', seen), 'NORTHGATE POWER-FLO TECH CO ROCHESTER, ROCHESTER, NY', scope)).toBe(false);
    expect(seen).toEqual(['NORTHGATE POWER-FLO TECH CO ROCHESTER, ROCHESTER, NY']);
  });

  it('keeps a name matching more of theirs than can be offered back', async () => {
    expect(await outsideTheirBook(deps('ambiguous'), 'EASTSIDE ELEC SPLY', scope)).toBe(false);
  });

  it('keeps an account of theirs that holds no figures', async () => {
    expect(await outsideTheirBook(deps('no_figures'), 'RIVERBEND CONTROLS & DIST, LLC, CRANBERRY TWP, PA', scope)).toBe(false);
  });

  it('still reads a name nothing of theirs matches as outside', async () => {
    expect(await outsideTheirBook(deps('none'), 'Shelton Enterprises Of Northern Ohio Holdings Group', scope)).toBe(true);
  });
});
