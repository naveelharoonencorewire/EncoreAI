import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksByCustomerType, asksWhoIsGrowing, customerTypeIn, GROWTH_NOTE, SPOKEN_PORTFOLIO_VIEWS } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// the book split by customer type: each type's sales and order value, one type on its own, and the fastest growing accounts of a type

const TYPES = ['Government', 'Industrial', 'Engineering', 'Asssembly  Plant'];

describe('the words', () => {
  it('hears growing fastest, a measure by type, and a type their book carries', () => {
    expect(asksWhoIsGrowing('Which of my Contractor accounts are growing fastest?')).toBe(true);
    expect(asksWhoIsGrowing('Which accounts are selling less on more orders?')).toBe(false);
    expect(asksByCustomerType("What's my average order value by customer segment?")).toBe(true);
    expect(customerTypeIn('which of my government accounts', TYPES)).toBe('Government');
    expect(customerTypeIn('my assembly plants', TYPES)).toBeNull();
    expect(customerTypeIn('my Asssembly Plants', TYPES)).toBe('Asssembly  Plant');
  });

  // read from the words in code, so the spoken tool's schema stays as it was and the routing gate has nothing new to measure
  it('keeps the growth list off the spoken tool', () => {
    expect(SPOKEN_PORTFOLIO_VIEWS).not.toContain('growth');
  });
});

describe('the tool', () => {
  const tools = (): SalesToolRouter => router();

  it('gives each type its accounts, both years of sales and its order value', async () => {
    const r = await tools().runPortfolio({ scope: scopeFromToken('dana'), view: 'type_mix' });
    const labels = r.entries[0]?.facts.map((f) => f.label) ?? [];
    expect(labels).toEqual(expect.arrayContaining(['Accounts of this type', 'Average order value']));
    expect(labels.some((l) => /Sales/.test(l))).toBe(true);
  });

  it('narrows to the one type named', async () => {
    const r = await tools().runPortfolio({ scope: scopeFromToken('dana'), view: 'type_mix', customerType: 'Industrial' });
    expect(r.entries.map((e) => e.name)).toEqual(['Industrial']);
  });

  it('lists only the accounts that grew, largest increase first, inside the type named', async () => {
    const all = await tools().runPortfolio({ scope: scopeFromToken('dana'), view: 'growth' });
    expect(all.entries.map((e) => e.name)).toEqual(['Hollis Partners']);
    const none = await tools().runPortfolio({ scope: scopeFromToken('dana'), view: 'growth', customerType: 'Government' });
    expect(none.entries).toEqual([]);
  });
});

class SentTheOpportunity extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: 'opportunity',
      requiresClarification: false,
      missingRequiredFields: [],
      customerName: 'Industrial',
    } as Classification;
  }
}

class SentTheLargest extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: 'largest',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { customerName: null, productName: null, period: null, region: null },
    } as Classification;
  }
}

describe('the largest accounts of one type', () => {
  it('ranks only the accounts of the type named, by sales or by gross profit', async () => {
    for (const view of ['largest', 'largest_gp'] as const) {
      const all = await router().runPortfolio({ scope: scopeFromToken('dana'), view });
      expect(all.entries.length).toBeGreaterThan(1);
      const r = await router().runPortfolio({ scope: scopeFromToken('dana'), view, customerType: 'Industrial' });
      expect(r.entries.map((e) => e.name)).toEqual(['Hollis Partners']);
      expect(r.customerType).toBe('Industrial');
    }
  });

  it('answers my biggest industrial customers with that type alone, and says so', async () => {
    const r = await pipeline({ llm: new SentTheLargest() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'Who are my biggest industrial customers?',
      'c1',
    );
    const w = r.answer?.written ?? '';
    expect(w).toContain('your largest Industrial accounts by sales');
    expect(w).toContain('Hollis Partners');
    expect(w).not.toContain('Williams Collective');
    expect(r.answer?.spoken).toContain('Hollis Partners is your largest Industrial account');
  });

  it('keeps every account when no type is said', async () => {
    const r = await pipeline({ llm: new SentTheLargest() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'Who are my biggest customers?',
      'c1',
    );
    expect(r.answer?.written).toContain('Williams Collective');
  });
});

describe('the pipeline', () => {
  it('answers growing fastest in a type with the growth list, not the opportunity ranking', async () => {
    const llm = new SentTheOpportunity();
    const p = pipeline({ llm });
    const r = await p.run(randomUUID(), scopeFromToken('dana'), 'Which of my Industrial accounts are growing fastest?', 'c1');
    const w = r.answer?.written ?? '';
    expect(w).toContain('Hollis Partners');
    expect(w).not.toContain('Opportunity behind the account');
    expect(w).toContain(GROWTH_NOTE);
  });
});
