import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, ProductGroupList } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { productGroupsAnswer } from '../src/answer/group-answer';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// "what should they be buying more of" is what to push, and a list of every group they lack ran to 155 rows of a few dollars each

function readsAsGaps(): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return {
        ...c,
        intent: 'product_groups',
        groupFilter: 'gap',
        recommendedTool: 'GetCustomerProductGroups',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    }
  })();
}

async function ask(text: string) {
  return pipeline({ llm: readsAsGaps() }).run(randomUUID(), scopeFromToken('dana'), text, randomUUID());
}

describe('what they should buy more of', () => {
  it('is the recommendation, not the list of groups they buy nothing in', async () => {
    const r = await ask('What products should Williams Collective be buying more of?');
    expect(r.intent).toBe('recommendation');
  });

  it('leaves the gaps asked for as the list', async () => {
    const r = await ask('What product groups is Williams Collective not buying?');
    expect(r.intent).toBe('product_groups');
  });
});

function gaps(n: number): ProductGroupList {
  return {
    customer: { custId: 1, name: 'Williams Collective', customerType: 'Contractor' },
    source: 'test',
    filter: 'gap',
    groups: Array.from({ length: n }, (_, i) => ({
      name: `Group ${String.fromCharCode(65 + (i % 26))}${Math.floor(i / 26)}`,
      buying: false,
      model: { value: 100 - i, display: `$${100 - i}` },
    })) as unknown as ProductGroupList['groups'],
    buyingCount: 2,
    potentialCount: n + 2,
    asOf: 'September 2026',
    partial: false,
  };
}

describe('the list of groups they buy nothing in', () => {
  it('lists the ten largest and says the rest are smaller', () => {
    const a = productGroupsAnswer(gaps(40));
    const rows = a.written.split('\n').filter((l) => l.startsWith('- Group'));
    expect(rows).toHaveLength(10);
    expect(a.written).toContain('$100');
    expect(a.written).not.toContain('$90');
    expect(a.written).toContain("The other groups they buy nothing in are smaller, so they aren't listed.");
    expect(a.spoken).toContain('the largest are on screen');
    expect(new ValidationService().validateProductGroups(a, gaps(40)).ok).toBe(true);
  });

  it('lists a short one whole', () => {
    const a = productGroupsAnswer(gaps(6));
    expect(a.written.split('\n').filter((l) => l.startsWith('- Group'))).toHaveLength(6);
    expect(a.written).not.toContain('are smaller');
  });
});
