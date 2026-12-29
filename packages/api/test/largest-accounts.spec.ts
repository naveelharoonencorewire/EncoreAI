import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PORTFOLIO_TITLE, isPortfolioView } from '@nudge/shared';
import { guardRefusal } from '../src/classification/refusal-guard';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked for their biggest accounts, the opportunity ranking is a real list of the wrong thing, with figures

describe('the biggest accounts are ranked by what they buy', () => {
  it('is a view of its own rather than the opportunity list', () => {
    expect(isPortfolioView('largest')).toBe(true);
    expect(PORTFOLIO_TITLE.largest).not.toBe(PORTFOLIO_TITLE.opportunity);
    expect(PORTFOLIO_TITLE.largest).toContain('sales');
  });

  it('answers where are my largest accounts', async () => {
    const r = await pipeline().run('s1', scopeFromToken('dana'), 'where are my largest accounts', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written).toContain(PORTFOLIO_TITLE.largest);
  });

  it('answers who are my biggest customers', async () => {
    const r = await pipeline().run('s2', scopeFromToken('dana'), 'who are my biggest customers', randomUUID());
    expect(r.answer?.written).toContain(PORTFOLIO_TITLE.largest);
  });

  it('ranks them by sales, largest first', async () => {
    const r = await pipeline().run('s3', scopeFromToken('dana'), 'what are my largest accounts', randomUUID());
    const sales = (r.answer?.written.match(/\$[\d,]+/g) ?? []).map((s) => Number(s.replace(/[^0-9]/g, '')));
    expect(sales.length).toBeGreaterThan(1);
    // the first figure of each account is its sales this year, so the leading one has to be the biggest
    expect(sales[0]).toBe(Math.max(...sales));
  });

  it('still narrows to a group when the rep names one', async () => {
    const r = await pipeline().run('s4', scopeFromToken('dana'), 'who are my largest customers in Lighting', randomUUID());
    expect(r.answer?.written).not.toContain(PORTFOLIO_TITLE.largest);
  });

  it('does not take a question about growth as a question about size', () => {
    expect(guardRefusal('unsupported_request', 'which of my accounts should I target', null).portfolioView).toBe('opportunity');
    expect(guardRefusal('unsupported_request', 'which of my accounts are dropping the most', null).portfolioView).toBe('declines');
    // both words are in the question and the fall has to win, since a big account that is falling is a decline question
    expect(guardRefusal('unsupported_request', 'which of my biggest accounts are falling', null).portfolioView).toBe('declines');
    expect(guardRefusal('unsupported_request', 'who are my biggest customers', null).portfolioView).toBe('largest');
  });
});

describe('the biggest products are products, not accounts', () => {
  it('has a whole-book item view that needs no group', () => {
    expect(isPortfolioView('top_items')).toBe(true);
    expect(PORTFOLIO_TITLE.top_items).toContain('products');
  });

  it('answers what are my largest products', async () => {
    // it must not ask which product group the rep meant, since they mean all of them
    const r = await pipeline().run('s5', scopeFromToken('dana'), 'what are my largest products', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain(PORTFOLIO_TITLE.top_items);
    expect(r.answer?.written).not.toContain('which product group');
  });

  it('does not answer a product question with a list of accounts', async () => {
    const r = await pipeline().run('s6', scopeFromToken('dana'), 'what are my biggest products', randomUUID());
    expect(r.answer?.written).not.toContain(PORTFOLIO_TITLE.largest);
  });

  it('still narrows to a group when the rep names one', async () => {
    const r = await pipeline().run('s7', scopeFromToken('dana'), 'what are my most popular items in Lighting', randomUUID());
    expect(r.answer?.written).not.toContain(PORTFOLIO_TITLE.top_items);
  });

  it('ranks the book by what it spends rather than by how many accounts buy', async () => {
    const r = await pipeline().run('s8', scopeFromToken('dana'), 'what are my largest products', randomUUID());
    const sales = (r.answer?.written.match(/\$[\d,]+/g) ?? []).map((v) => Number(v.replace(/[^0-9]/g, '')));
    expect(sales.length).toBeGreaterThan(1);
    expect(sales[0]).toBe(Math.max(...sales));
  });
});
