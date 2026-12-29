import { describe, it, expect } from 'vitest';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { groupsHolding } from '../src/data/portfolio-group';
import { pipeline } from './support/pipeline';

// the live model reads "what brand of lighting were they buying" as their top items, with nothing to keep it to one group
class ReadsItems extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'item_facts',
      itemView: 'top',
      itemSort: 'sales',
      requiresClarification: false,
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

describe('a brand asked of one product group keeps to that group and says what the codes can tell', () => {
  it('reads every group holding the phrase, and no group merely sharing a word', () => {
    const names = ['Lighting', 'Lighting Dimmers', 'Led Landscape Lighting', 'Flashlights', 'Plumbing Supplies'];
    expect(groupsHolding(names, 'Lighting')).toEqual(['Lighting', 'Lighting Dimmers', 'Led Landscape Lighting']);
  });

  it('lists only the group asked about and says the codes name no maker', async () => {
    const r = await pipeline({ llm: new ReadsItems() }).run(
      'brand',
      scopeFromToken('dana'),
      'Okay what brand of lighting is Williams Collective buying?',
      'c1',
    );
    const written = r.answer?.written ?? '';
    expect(written).toContain('Lighting (LT-5521)');
    expect(written).not.toContain('Plumbing Supplies');
    expect(written).toMatch(/item codes/);
  });

  it('leaves the top items whole when no group is named', async () => {
    const r = await pipeline({ llm: new ReadsItems() }).run('top', scopeFromToken('dana'), 'what are Williams Collective top items', 'c1');
    const written = r.answer?.written ?? '';
    expect(written).toContain('Plumbing Supplies');
    expect(written).not.toMatch(/item codes/);
  });

  it('says a group they never bought is not in their items, rather than that there are no item figures', async () => {
    const r = await pipeline({ llm: new ReadsItems() }).run(
      'none',
      scopeFromToken('dana'),
      'what brand of machinery is Williams Collective buying',
      'c1',
    );
    expect(r.answer?.spoken ?? '').toBe('None of the items Williams Collective bought over the last year are filed under Machinery.');
  });
});
