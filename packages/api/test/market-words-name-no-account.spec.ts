import { describe, it, expect } from 'vitest';
import type { CustomerRecord } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a market question opens its words with a trade word or a place, so an account whose name opens the same way is not offered back as meant

class OneAccountNamed extends MockDataProvider {
  constructor(private readonly name: string) {
    super();
  }
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const all = await super.listCustomers(ids);
    return all.map((c) => (c.custId === 184 ? { ...c, name: this.name, aliases: [] } : c));
  }
}

// the live model reads a market question as research with no subject
class MarketResearch extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'research',
      researchSubject: null,
      requiresClarification: false,
      entities: { ...c.entities, customerName: null },
    };
  }
}

async function asked(account: string, question: string): Promise<Awaited<ReturnType<ReturnType<typeof pipeline>['run']>>> {
  return pipeline({ data: new OneAccountNamed(account), llm: new MarketResearch() }).run('market', scopeFromToken('dana'), question, 'c1');
}

describe('a market question with an account named like its words', () => {
  it('answers the trade question about electrical distributors without offering ELECTRICAL DESIGN IN', async () => {
    const r = await asked('ELECTRICAL DESIGN IN', 'Who are the largest electrical distributors in the US right now?');
    expect(r.outcome).toBe('answered');
    expect(r.clarificationQuestion ?? '').not.toMatch(/Did you mean/);
  });

  it('answers the trade question about the United States without offering UNITED STATES POSTAL', async () => {
    const r = await asked(
      'UNITED STATES POSTAL (GOVT.)',
      'What market changes could affect demand for motor control products in the United States?',
    );
    expect(r.outcome).toBe('answered');
    expect(r.clarificationQuestion ?? '').not.toMatch(/Did you mean/);
  });

  it('answers the current price of copper without offering CURRENT POWER SOLUTI', async () => {
    const r = await asked('CURRENT POWER SOLUTI', 'What is the current price of copper?');
    expect(r.clarificationQuestion ?? '').not.toMatch(/Did you mean/);
    expect(r.answer?.written ?? '').not.toContain('CURRENT POWER SOLUTI');
  });

  it('still offers an account misspelled past the typo pass', async () => {
    const r = await asked('HIDALGO INNOVATIONS', 'look at hidalgo inovashuns');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toMatch(/^Did you mean HIDALGO INNOVATIONS/);
  });
});
