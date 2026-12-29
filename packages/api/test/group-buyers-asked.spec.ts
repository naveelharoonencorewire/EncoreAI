import { describe, expect, it } from 'vitest';
import type { PortfolioView } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the live classifier files "which of my customers buy X" under the customer types view with X in the product slot
class ReadsTheBook extends FakeLlmProvider {
  constructor(
    private readonly view: PortfolioView,
    private readonly product: string,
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
}

async function asked(view: PortfolioView, product: string, text: string) {
  const r = await pipeline({ llm: new ReadsTheBook(view, product) }).run(`book-${text}`, scopeFromToken('dana'), text, 'c1');
  return { r, notes: r.spans.map((s) => s.detail ?? '').join('\n') };
}

describe('which of their accounts buy a product group', () => {
  it('reads a product named beside the customer types view as the largest accounts in that group', async () => {
    const { r, notes } = await asked('type_mix', 'Lighting', 'which of my customers buy lighting?');
    expect(notes).toMatch(/view=group_leaders group=Lighting/);
    expect(r.answer?.written ?? '').not.toMatch(/customer types/);
  });

  it('keeps the customer types view when no product is named', async () => {
    const { notes } = await asked('type_mix', '', 'what kinds of customers do I have?');
    expect(notes).toMatch(/view=type_mix/);
  });
});
