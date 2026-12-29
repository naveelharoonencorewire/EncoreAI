import { describe, it, expect } from 'vitest';
import type { BookWindow, PermissionScope } from '@nudge/shared';
import type { OrderCountRow, QuietRow, WindowSalesRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { EntityContext } from '../src/data/entity-context.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// counts the three reads of the whole entity's ledger, which are cached apart from any rep's scope
class Counting extends MockDataProvider {
  reads = { quiet: 0, sales: 0, counts: 0 };
  override async getQuietBetween(from: string, to: string): Promise<QuietRow[]> {
    this.reads.quiet += 1;
    return super.getQuietBetween(from, to);
  }
  override async getSalesBetween(from: string, to: string): Promise<WindowSalesRow[]> {
    this.reads.sales += 1;
    return super.getSalesBetween(from, to);
  }
  override async getOrderCounts(): Promise<OrderCountRow[]> {
    this.reads.counts += 1;
    return super.getOrderCounts();
  }
}

const entities = new EntityContext(1001, [
  { id: 1001, name: 'First', hasTerritories: true },
  { id: 1002, name: 'Second', hasTerritories: true },
]);

const QUARTER: BookWindow = { label: 'the last 3 months', unit: 'months', count: 3 };

async function askAll(tools: SalesToolRouter, entity: number, scope: PermissionScope): Promise<void> {
  await entities.run(entity, () => tools.runPortfolio({ scope, view: 'stopped' }));
  await entities.run(entity, () => tools.runPortfolio({ scope, view: 'type_mix' }));
  await entities.run(entity, () => tools.runPortfolio({ scope, view: 'largest', window: QUARTER }));
}

describe('a read of the whole entity is cached per entity and shared by every rep at it', () => {
  it('reads once for two reps at the same entity', async () => {
    const data = new Counting();
    const tools = router(data);
    await askAll(tools, 1001, scopeFromToken('dana'));
    await askAll(tools, 1001, scopeFromToken('marcus'));
    expect(data.reads).toEqual({ quiet: 1, sales: 1, counts: 1 });
  });

  it('reads again for the same rep at another entity, so one entity is never served the other ledger', async () => {
    const data = new Counting();
    const tools = router(data);
    await askAll(tools, 1001, scopeFromToken('dana'));
    await askAll(tools, 1002, scopeFromToken('dana'));
    expect(data.reads).toEqual({ quiet: 2, sales: 2, counts: 2 });
  });
});
