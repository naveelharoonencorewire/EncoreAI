import { describe, it, expect } from 'vitest';
import type { CustomerRef, PermissionScope } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

const revenueOnly: PermissionScope = {
  tenantId: '1001',
  userId: 'u-rev-only',
  displayName: 'Revenue feed only',
  roles: ['rep'],
  custIds: [1, 165],
  allowedCategories: ['Revenue'],
};

const answers = new AnswerGenerationService(new FakeLlmProvider());
const validator = new ValidationService();

describe('item provider ranks by the requested metric', () => {
  it('by sales: highest-sales item leads', async () => {
    const items = await new MockDataProvider().getItems(1, 5, 'sales');
    expect(items).toHaveLength(5);
    expect(items[0].label).toContain('Plumbing Supplies'); // $30,641, the top seller
    const sales = items.map((it) => it.facts.find((f) => f.key === 'item_sales')?.value ?? 0);
    expect([...sales].sort((a, b) => b - a)).toEqual(sales);
  });

  it('by units: highest-quantity item leads instead', async () => {
    const items = await new MockDataProvider().getItems(1, 5, 'units');
    expect(items[0].label).toContain('Power Generation'); // 87,000 units, the volume leader
    const units = items.map((it) => it.facts.find((f) => f.key === 'item_units')?.value ?? 0);
    expect([...units].sort((a, b) => b - a)).toEqual(units);
  });

  it('respects the limit', async () => {
    expect(await new MockDataProvider().getItems(1, 2, 'sales')).toHaveLength(2);
  });

  it('is empty for an account with no items', async () => {
    expect(await new MockDataProvider().getItems(999, 5, 'sales')).toEqual([]);
  });
});

describe('items are Revenue-gated, with per-item margin behind Pricing', () => {
  it('a Revenue-only rep sees sales and units but not per-item margin', async () => {
    const list = await router().runItems({ customer: williams, scope: revenueOnly, sort: 'sales' });
    expect(list.items.length).toBe(5);
    const keys = list.items.flatMap((it) => it.facts.map((f) => f.key));
    expect(keys).toContain('item_sales');
    expect(keys).not.toContain('item_margin');
  });

  it('a full-feed rep sees per-item margin too', async () => {
    const list = await router().runItems({ customer: williams, scope: scopeFromToken('dana'), sort: 'sales' });
    const keys = list.items.flatMap((it) => it.facts.map((f) => f.key));
    expect(keys).toContain('item_margin');
  });

  it('a rep with no Revenue feed gets nothing', async () => {
    const noFeeds: PermissionScope = { ...revenueOnly, allowedCategories: [] };
    const list = await router().runItems({ customer: williams, scope: noFeeds, sort: 'sales' });
    expect(list.items).toHaveLength(0);
  });
});

describe('the ranked metric leads the answer', () => {
  it('by units, the list title and lead fact are units', async () => {
    const list = await router().runItems({ customer: williams, scope: revenueOnly, sort: 'units' });
    expect(list.title).toBe('top items by units');
    expect(list.items[0].facts[0].key).toBe('item_units');
  });
});

describe('item answer is grounded and validated', () => {
  it('quotes item figures verbatim and passes validation (SKU codes included)', async () => {
    const list = await router().runItems({ customer: williams, scope: scopeFromToken('dana'), sort: 'sales' });
    const answer = answers.items(list);
    expect(answer.written.includes('$30,641')).toBe(true);
    expect(answer.written.includes('4325394')).toBe(true); // the SKU code is grounded data
    expect(validator.validateItemList(answer, list).ok).toBe(true);
  });

  it('does not read SKU codes aloud in the spoken form', async () => {
    const list = await router().runItems({ customer: williams, scope: scopeFromToken('dana'), sort: 'sales' });
    const answer = answers.items(list);
    expect(answer.spoken.includes('4325394')).toBe(false);
  });

  it('rejects an invented figure', async () => {
    const list = await router().runItems({ customer: williams, scope: scopeFromToken('dana'), sort: 'sales' });
    const good = answers.items(list);
    const tampered = { ...good, written: `${good.written}\n- Invented (0000) - Sales $999,999` };
    expect(validator.validateItemList(tampered, list).ok).toBe(false);
  });
});
