import { describe, expect, it } from 'vitest';
import type { ProductLine } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ApplicationInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a kind of product narrower than any group, filed by the model under one of the groups their data holds
class FilesTheProduct extends FakeLlmProvider {
  offered: readonly string[] = [];
  view: 'group_leaders' | 'group_items' = 'group_leaders';
  constructor(
    private readonly product: string,
    private readonly filed: string | null,
  ) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: this.view,
      requiresClarification: false,
      entities: { ...c.entities, customerName: null, productName: this.product },
    };
  }
  async lineForProduct({ offered }: ApplicationInput): Promise<ProductLine | null> {
    this.offered = offered;
    return this.filed ? { product: this.product, group: this.filed } : null;
  }
}

async function asked(product: string, filed: string | null, text: string) {
  const llm = new FilesTheProduct(product, filed);
  const r = await pipeline({ llm }).run(`filed-${text}`, scopeFromToken('dana'), text, 'c1');
  return { r, llm, notes: r.spans.map((s) => s.detail ?? '').join('\n') };
}

describe('which of their customers buy a kind of product no group is named for', () => {
  it('lists the accounts buying the group their data files it under, and says so', async () => {
    const { r, llm, notes } = await asked('high bays', 'Lighting', 'which of my customers buy high bays?');
    expect(llm.offered).toContain('Lighting');
    expect(notes).toMatch(/asked about high bays, which their data files under Lighting/);
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(/^Your data files high bays under Lighting, so these are your accounts buying Lighting\./);
    expect(r.answer?.written ?? '').not.toMatch(/I don't know which product group you mean/);
  });

  it('says it is the items in the group when the items view is read', async () => {
    const llm = new FilesTheProduct('high bays', 'Lighting');
    llm.view = 'group_items';
    const r = await pipeline({ llm }).run('filed-items', scopeFromToken('dana'), 'which customers buy high bays?', 'c1');
    expect(r.answer?.written ?? '').toMatch(
      /^Your data files high bays under Lighting, so these are the items your accounts buy most in Lighting\./,
    );
  });

  it('asks no model when the words already name a group', async () => {
    const { llm } = await asked('Lighting', 'Electronics', 'which of my customers buy lighting?');
    expect(llm.offered).toEqual([]);
  });

  it('still says it does not know the group when the model files it under none', async () => {
    const { r } = await asked('gizmos', null, 'which of my customers buy gizmos?');
    expect(r.answer?.written ?? '').toMatch(/I don't know which product group you mean/);
  });
});
