import { describe, it, expect } from 'vitest';
import type { CustomerRecord } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a bare yes or no answers what was said, so an account whose name starts with the word is never what it names

class AnAccountCalledYes extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const all = await super.listCustomers(ids);
    return all.map((c) => (c.custId === 184 ? { ...c, name: 'YES ELECTRIC', aliases: [] } : c));
  }
}

// the live model reads the yes as more about the account in play, and names it
class YesIsTheAccountInPlay extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return /^(?:yes|no)$/i.test(req.text.trim())
      ? {
          ...c,
          intent: 'customer_briefing',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'Williams Collective' },
        }
      : c;
  }
}

describe('a bare yes or no after an answer', () => {
  for (const said of ['yes', 'no']) {
    it(`never reads "${said}" as the account YES ELECTRIC`, async () => {
      const p = pipeline({ data: new AnAccountCalledYes(), classifierLlm: new YesIsTheAccountInPlay() });
      await p.run('yes', scopeFromToken('dana'), 'brief me on Williams Collective', 'c1');
      const r = await p.run('yes', scopeFromToken('dana'), said, 'c2');
      expect(r.resolvedCustomerName).not.toBe('YES ELECTRIC');
    });
  }

  it('still finds YES ELECTRIC when the rep names it', async () => {
    const p = pipeline({ data: new AnAccountCalledYes() });
    const r = await p.run('yes', scopeFromToken('dana'), 'brief me on Yes Electric', 'c1');
    expect(r.resolvedCustomerName).toBe('YES ELECTRIC');
  });
});
