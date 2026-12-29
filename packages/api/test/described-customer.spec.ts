import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { describesACustomer } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a customer described by what they buy reads as a product group question, and must not be asked which customer

const dana = scopeFromToken('dana');

describe('a customer described by what they buy', () => {
  it('is read from the words however the rep puts it', () => {
    for (const said of [
      'Customer buys fixtures and occupancy sensors. What are they missing?',
      'Customer buys fixtures and occupancy sensors.',
      'My customer buys fixtures and occupancy sensors. What categories are they missing?',
      'A contractor I work with buys a lot of wire and conduit but no fittings. What should I suggest?',
    ])
      expect(describesACustomer(said), said).toBe(true);
  });

  it('is not a question about their own accounts', () => {
    for (const said of [
      'Which customers buy wire?',
      'Does this customer buy fittings?',
      'What does Williams Collective buy?',
      'How many of my customers buy lighting?',
    ])
      expect(describesACustomer(said), said).toBe(false);
  });
});

// as the live model classifies it: a product group question with nobody named
class AsLive extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (/fixtures and occupancy/i.test(req.text)) {
      return {
        ...c,
        intent: 'product_groups',
        requiresClarification: true,
        clarificationQuestion: 'Which customer would you like?',
        entities: { ...c.entities, customerName: null },
      };
    }
    return c;
  }
}

describe('asked typed', () => {
  it('is answered from the trade rather than asked which customer', async () => {
    const r = await pipeline({ llm: new AsLive() }).run(
      randomUUID(),
      dana,
      'Customer buys fixtures and occupancy sensors. What are they missing?',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('industry_knowledge');
  });
});
