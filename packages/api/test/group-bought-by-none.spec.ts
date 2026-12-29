import { describe, expect, it } from 'vitest';
import type { PortfolioView } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a group they hold that no account of theirs bought, asked as who buys it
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

describe('who buys a group no account of theirs bought', () => {
  it('says none of theirs did, then who buys it in general', async () => {
    const { r, notes } = await asked('group_leaders', 'motor control centers', 'who buys motor control centers?');
    expect(notes).toMatch(/none of their accounts bought "Control", so answered from the trade/);
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(/^None of your accounts bought Control last year, so this is who buys it in general\./);
  });

  it('stays with their own accounts when the words ask about them', async () => {
    const { notes } = await asked('group_leaders', 'motor control centers', 'which of my customers buy motor control centers?');
    expect(notes).not.toMatch(/answered from the trade/);
  });
});
