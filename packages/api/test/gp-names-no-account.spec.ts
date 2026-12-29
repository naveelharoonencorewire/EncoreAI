import { describe, it, expect } from 'vitest';
import type { CustomerRecord } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// GP is gross profit, so a capital GP in a question with no account named is no name to put to the book, where GP LAND & CARPET would take it

class AnAccountCalledGp extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const all = await super.listCustomers(ids);
    return all.map((c) => (c.custId === 184 ? { ...c, name: 'GP LAND & CARPET COR', aliases: [] } : c));
  }
}

// the live model reads the question as pricing and names no account
class PricingWithNoAccount extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return /increase GP/i.test(req.text) ? { ...c, intent: 'pricing', entities: { ...c.entities, customerName: null } } : c;
  }
}

describe('GP in a question that names no account', () => {
  it('is not read as the account GP LAND & CARPET', async () => {
    const run = pipeline({ data: new AnAccountCalledGp(), classifierLlm: new PricingWithNoAccount() });
    const r = await run.run('gp-1', scopeFromToken('dana'), 'How would i increase GP?', 'c1');
    expect(r.resolvedCustomerName).not.toBe('GP LAND & CARPET COR');
    expect(r.tool).toBeNull();
  });

  it('still finds the account when the rep names it', async () => {
    const run = pipeline({ data: new AnAccountCalledGp() });
    const r = await run.run('gp-2', scopeFromToken('dana'), 'Give me a briefing on GP Land & Carpet', 'c1');
    expect(r.resolvedCustomerName).toBe('GP LAND & CARPET COR');
  });
});
