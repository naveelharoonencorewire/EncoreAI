import { describe, it, expect } from 'vitest';
import type { ProductGroup } from '@nudge/shared';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { itemLabel } from '../src/data/item-facts';
import type { ItemRaw } from '../src/data/item-facts';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a distributor files what it never classified as "Unassigned", which read out as the product type an account buys most

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());

class UnassignedLeads extends MockDataProvider {
  override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    const real = await super.getGroupPerformance(custId);
    const top = Math.max(...real.map((r) => r.sales ?? 0));
    return [{ ...real[0], name: 'Unassigned', sales: top * 2, currentYear: top * 2 }, ...real];
  }

  override async getProductGroups(custId: number): Promise<ProductGroup[]> {
    const real = await super.getProductGroups(custId);
    const bought = real.find((g) => g.buying && g.sales);
    const gap = real.find((g) => !g.buying);
    return [...(bought ? [{ ...bought, name: 'Unassigned' }] : []), ...(gap ? [{ ...gap, name: 'Unassigned ' }] : []), ...real];
  }
}

class OnlyUnassigned extends UnassignedLeads {
  override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    return (await super.getGroupPerformance(custId)).slice(0, 1);
  }

  override async getProductGroups(custId: number): Promise<ProductGroup[]> {
    return (await super.getProductGroups(custId)).slice(0, 1);
  }
}

describe('the product type an account buys most, where some of it is filed as Unassigned', () => {
  it('ranks only real groups, and says how much of their buying has no product type', async () => {
    const list = await router(new UnassignedLeads()).runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups.map((g) => g.name)).not.toContain('Unassigned');
    const untyped = list.totals.find((f) => f.key === 'untyped_sales');
    expect(untyped).toBeTruthy();
    const answer = answers.groupPerformance(list);
    expect(answer.spoken).not.toContain('Unassigned');
    expect(answer.spoken.startsWith(`${williams.name}`)).toBe(true);
    expect(answer.spoken).toContain(`${list.groups[0].name} is`);
    expect(answer.spoken).toContain(`${untyped?.display} of their buying has no product type in your data.`);
    expect(answer.written).toContain(`Purchases with no product type in your data: ${untyped?.display}`);
    expect(new ValidationService().validateGroupPerformance(answer, list).violations).toEqual([]);
  });

  it('counts the untyped buying in a share of everything they bought', async () => {
    const list = await router(new UnassignedLeads()).runGroupPerformance({ customer: williams, scope, view: 'concentration' });
    const typed = list.totals.find((f) => f.key === 'group_total_sales')?.value ?? 0;
    const untyped = list.totals.find((f) => f.key === 'untyped_sales')?.value ?? 0;
    const share = list.totals.find((f) => f.key === 'top_group_share')?.value ?? 0;
    const top = Math.max(...list.groups.map((g) => g.sales));
    expect(share).toBeCloseTo((100 * top) / (typed + untyped), 1);
  });

  it('says product types are not available when that is all there is', async () => {
    const list = await router(new OnlyUnassigned()).runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups).toEqual([]);
    expect(answers.groupPerformance(list).spoken).toBe(
      `Product types aren't available for ${williams.name}: none of their purchases has a product type in your data.`,
    );
  });

  it('leaves an account with no Unassigned group as it was', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.totals.some((f) => f.key === 'untyped_sales')).toBe(false);
    expect(answers.groupPerformance(list).spoken).not.toContain('no product type');
  });
});

describe('the product group list, where some of it is filed as Unassigned', () => {
  it('lists only real groups and says the untyped buying apart', async () => {
    const list = await router(new UnassignedLeads()).runProductGroups({ customer: williams, scope, filter: 'all' });
    expect(list.groups.some((g) => g.name.trim() === 'Unassigned')).toBe(false);
    expect(list.untyped).toBeTruthy();
    const answer = answers.productGroups(list);
    expect(answer.spoken).toContain(`${list.untyped?.display} of their buying has no product type in your data.`);
    expect(answer.written).toContain(`Purchases with no product type in your data: ${list.untyped?.display}`);
  });

  it('never offers Unassigned as a group they could start buying', async () => {
    const list = await router(new UnassignedLeads()).runProductGroups({ customer: williams, scope, filter: 'gap' });
    expect(list.groups.some((g) => g.name.trim() === 'Unassigned')).toBe(false);
    expect(answers.productGroups(list).spoken).not.toContain('no product type');
  });

  it('says product types are not available when that is all there is', async () => {
    const list = await router(new OnlyUnassigned()).runProductGroups({ customer: williams, scope, filter: 'all' });
    expect(answers.productGroups(list).spoken).toBe(
      `Product types aren't available for ${williams.name}: none of their purchases has a product type in your data.`,
    );
  });
});

describe('an item whose only name is its product group', () => {
  it('is named by its code alone when the group is Unassigned', () => {
    const raw = (productCategory: string): ItemRaw =>
      ({ itemCode: 'JOB-2401A-BROZ', itemDescription: 'JOB-2401A-BROZ', productCategory }) as unknown as ItemRaw;
    expect(itemLabel(raw('Unassigned'))).toBe('JOB-2401A-BROZ');
    expect(itemLabel(raw('Drives'))).toBe('Drives (JOB-2401A-BROZ)');
  });
});
