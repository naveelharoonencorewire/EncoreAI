import { describe, it, expect } from 'vitest';
import type { AccountItemList, CustomerRef, PermissionScope } from '@nudge/shared';
import type { HistoryResult } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { formatDate } from '../src/data/history-facts';
import { looksLikeCode, normaliseSpokenCode } from '../src/resolution/spoken-code';
import { router } from './support/pipeline';

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

const noFeeds: PermissionScope = {
  tenantId: '1001',
  userId: 'u-none',
  displayName: 'No feeds',
  roles: ['rep'],
  custIds: [1],
  allowedCategories: [],
};

const answers = new AnswerGenerationService(new FakeLlmProvider());
const validator = new ValidationService();
const priya = scopeFromToken('priya');

// narrows to the success case, failing with the actual status when it is not
function expectOk(res: HistoryResult): { list: AccountItemList; taps: { code: string }[] } {
  if (res.status !== 'ok') throw new Error(`expected ok, got ${res.status}`);
  return res;
}

const base = { customer: williams, scope: priya, itemCode: null, invoiceNumber: null };

describe('formatDate', () => {
  it('renders a readable date, no dashes', () => {
    expect(formatDate('2025-06-15')).toBe('15 Jun 2025');
  });
  it('is empty for a missing or bad date', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDate('not a date')).toBe('');
  });
});

describe('dictated codes are normalised', () => {
  it('joins spaced digits and spoken punctuation', () => {
    expect(normaliseSpokenCode('s 4906561 point 15')).toBe('S4906561.15');
    expect(normaliseSpokenCode('4 325 394')).toBe('4325394');
  });
  it('tells a code from a spoken product name', () => {
    expect(looksLikeCode('4325394')).toBe(true);
    expect(looksLikeCode('LT-5521')).toBe(true);
    expect(looksLikeCode('lighting')).toBe(false);
  });
});

describe('the tap path: an exact code still works', () => {
  it("an item code returns that item's purchase history", async () => {
    const res = expectOk(await router().runHistory({ ...base, itemCode: '4325394' }));
    expect(res.list.title).toContain('4325394');
    expect(res.list.items.length).toBe(3);
  });

  it("an invoice number returns that invoice's lines, each with a tappable code", async () => {
    const res = expectOk(await router().runHistory({ ...base, invoiceNumber: 'S4789497' }));
    expect(res.list.title).toBe('invoice S4789497');
    expect(res.list.items.length).toBe(3);
    expect(res.taps.map((t) => t.code)).toContain('4325394');
  });
});

describe('the spoken path: a rep never has to say a SKU', () => {
  it("resolves a spoken product name to that category's history", async () => {
    const res = expectOk(await router().runHistory({ ...base, itemQuery: 'lighting' }));
    expect(res.list.title).toBe('Lighting order history');
    expect(res.list.items.length).toBe(2);
    // the specific SKUs come back as taps, so the rep can drill in without speaking a code
    expect(res.taps.length).toBeGreaterThan(0);
    expect(res.taps[0].code).toBe('LT-5521');
  });

  it('"their last invoice" needs no number at all', async () => {
    const res = expectOk(await router().runHistory({ ...base, latestInvoice: true }));
    // the most recent invoice in the seed data
    expect(res.list.title).toContain('15 Jun 2025');
    expect(res.list.items.length).toBe(3);
  });

  it('asks which when a spoken name matches more than one category', async () => {
    // "supplies" matches both Plumbing Supplies and Building Supplies
    const res = await router().runHistory({ ...base, itemQuery: 'supplies' });
    expect(res.status).toBe('ambiguous');
    if (res.status !== 'ambiguous') return;
    expect(res.options.length).toBeGreaterThan(1);
    expect(res.question).toContain('Which one');
  });

  it('reads a code the rep spoke without the word "sku", which the model files as words rather than a code', async () => {
    // the live model only fills itemCode when the question says "sku", so most phrasings arrive here as a query
    const res = expectOk(await router().runHistory({ ...base, itemQuery: '4325394' }));
    expect(res.list.title).toContain('4325394');
    expect(res.list.items.length).toBe(3);
  });

  it('still treats a spoken code that matches nothing as words, so the category search is not lost', async () => {
    const res = await router().runHistory({ ...base, itemQuery: 'LT-9999' });
    expect(res.status).toBe('not_found');
  });

  it('says so plainly when nothing matches', async () => {
    const res = await router().runHistory({ ...base, itemQuery: 'submarines' });
    expect(res.status).toBe('not_found');
  });

  it('asks for something to go on when given nothing', async () => {
    const res = await router().runHistory({ ...base });
    expect(res.status).toBe('need_input');
  });
});

describe('different history questions never share a cache entry', () => {
  it('an item lookup that also says "last order" does not poison the last-invoice lookup', async () => {
    // a key built with different precedence than the resolver files two different questions under one entry
    const r = router();
    const byItem = expectOk(await r.runHistory({ ...base, itemCode: '4325394', latestInvoice: true }));
    expect(byItem.list.title).toContain('4325394');

    const latest = expectOk(await r.runHistory({ ...base, latestInvoice: true }));
    expect(latest.list.title).toContain('their last invoice');

    const spoken = expectOk(await r.runHistory({ ...base, itemQuery: 'lighting', latestInvoice: true }));
    expect(spoken.list.title).toBe('Lighting order history');
  });
});

describe('history is gated on the Revenue feed', () => {
  it('reveals nothing without it', async () => {
    const res = await router().runHistory({ ...base, scope: noFeeds, itemCode: '4325394' });
    expect(res.status).toBe('not_found');
  });
});

describe('history answers are grounded and validated', () => {
  it('quotes dates and figures verbatim and passes validation', async () => {
    const res = expectOk(await router().runHistory({ ...base, itemCode: '4325394' }));
    const answer = answers.items(res.list);
    expect(answer.written.includes('15 Jun 2025')).toBe(true);
    expect(answer.written.includes('$7,660')).toBe(true);
    expect(validator.validateItemList(answer, res.list).ok).toBe(true);
  });

  it('validates the spoken-path answer too', async () => {
    const res = expectOk(await router().runHistory({ ...base, itemQuery: 'lighting' }));
    const answer = answers.items(res.list);
    expect(validator.validateItemList(answer, res.list).ok).toBe(true);
  });

  it('rejects an invented figure', async () => {
    const res = expectOk(await router().runHistory({ ...base, itemCode: '4325394' }));
    const good = answers.items(res.list);
    const tampered = { ...good, written: `${good.written}\n- 1 Jan 2099 - Sales $999,999` };
    expect(validator.validateItemList(tampered, res.list).ok).toBe(false);
  });
});

describe('returns', () => {
  it('reports the count and value', async () => {
    const group = await router().runReturns({ customer: williams, scope: priya });
    const byKey = Object.fromEntries(group.facts.map((f) => [f.key, f.display]));
    expect(byKey.returns_count).toBe('61');
    expect(byKey.returns_value).toBe('$24,441');
    // the rollup still supplies the two headline figures, and the line table is named alongside it once used
    expect(group.source).toContain('WebOpsRtn');
  });

  it('is gated on the Operations feed', async () => {
    const revenueOnly: PermissionScope = { ...noFeeds, allowedCategories: ['Revenue'] };
    const group = await router().runReturns({ customer: williams, scope: revenueOnly });
    expect(group.facts).toHaveLength(0);
  });

  it('answers grounded and validates', async () => {
    const group = await router().runReturns({ customer: williams, scope: priya });
    const answer = answers.returns(group);
    expect(answer.written.includes('61')).toBe(true);
    expect(validator.validateMetrics(answer, group).ok).toBe(true);
  });
});
