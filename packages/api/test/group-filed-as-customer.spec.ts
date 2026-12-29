import { describe, it, expect } from 'vitest';
import type { CustomerRecord, GroupOpportunityRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a group they hold whispers for, and an account with no figures whose name starts with the group's

class GroupAndAccount extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const all = await super.listCustomers(ids);
    return all.map((c) => (c.custId === 184 ? { ...c, name: 'Cleaning Equipment Products', aliases: [] } : c));
  }
  override async listOpportunityGroups(): Promise<string[]> {
    return ['Cleaning Equipment', 'Telecommunications'];
  }
  override async getGroupOpportunities(custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]> {
    const row = (custId: number, category: string): GroupOpportunityRow => ({
      custId,
      name: `Account ${custId}`,
      category,
      grossProfit: 5000,
      realistic: 10000,
      bought: 1000,
      couldBuy: 20000,
    });
    return custIds.filter((id) => id !== 184).flatMap((id) => categories.map((c) => row(id, c)));
  }
}

// the live model files the group as the customer and asks for a briefing on it
class FilesTheGroupAsTheCustomer extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const named = /Cleaning Equipment Products/.test(req.text)
      ? 'Cleaning Equipment Products'
      : /Cleaning Equipment/.test(req.text)
        ? 'Cleaning Equipment'
        : null;
    return named
      ? {
          ...c,
          intent: 'customer_briefing',
          requiresClarification: false,
          entities: { ...c.entities, customerName: named, productName: null },
        }
      : c;
  }
}

function run(question: string): ReturnType<ReturnType<typeof pipeline>['run']> {
  return pipeline({ data: new GroupAndAccount(), classifierLlm: new FilesTheGroupAsTheCustomer() }).run(
    'group',
    scopeFromToken('dana'),
    question,
    'c1',
  );
}

describe('a group the model files as the customer', () => {
  it('answers the group across the book, not the account named like it', async () => {
    const r = await run('What whispers do I have for Cleaning Equipment?');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.written).toContain('Cleaning Equipment opportunities across your accounts');
  });

  it('still answers about the account when the rep names it whole', async () => {
    const r = await run('What whispers do I have for Cleaning Equipment Products?');
    expect(r.resolvedCustomerName).toBe('Cleaning Equipment Products');
  });
});

describe('a group the model files as the customer with another account in play', () => {
  async function afterBriefing(question: string): ReturnType<ReturnType<typeof pipeline>['run']> {
    const p = pipeline({ data: new GroupAndAccount(), classifierLlm: new FilesTheGroupAsTheCustomer() });
    const s = scopeFromToken('dana');
    const first = await p.run('inplay', s, 'Brief me on Williams Collective', 'c1');
    expect(first.resolvedCustomerName).toBe('Williams Collective');
    return p.run('inplay', s, question, 'c2');
  }

  it('answers the group across the book, since the model left the account in play for the group', async () => {
    const r = await afterBriefing('What whispers do I have for Cleaning Equipment?');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.written).toContain('Cleaning Equipment opportunities across your accounts');
  });

  it('still answers about the account named like the group when the rep names it whole', async () => {
    const r = await afterBriefing('What whispers do I have for Cleaning Equipment Products?');
    expect(r.resolvedCustomerName).toBe('Cleaning Equipment Products');
  });
});

// the live model also keeps the account in play in the slot and asks for its briefing again
class KeepsTheAccountInPlay extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const inPlay = req.state?.activeCustomer?.name ?? null;
    return inPlay && /whispers/i.test(req.text)
      ? {
          ...c,
          intent: 'customer_briefing',
          requiresClarification: false,
          entities: { ...c.entities, customerName: inPlay, productName: null },
        }
      : c;
  }
}

describe('a group the rep holds asked for with the account in play left in the slot', () => {
  async function afterBriefing(question: string): ReturnType<ReturnType<typeof pipeline>['run']> {
    const p = pipeline({ data: new GroupAndAccount(), classifierLlm: new KeepsTheAccountInPlay() });
    const s = scopeFromToken('dana');
    await p.run('kept', s, 'Brief me on Williams Collective', 'c1');
    return p.run('kept', s, question, 'c2');
  }

  it('answers what they hold in the group across the book, not the briefing again', async () => {
    const r = await afterBriefing('What whispers do I have for Telecommunications?');
    expect(r.intent).toBe('portfolio');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.written).toContain('Telecommunications opportunities across your accounts');
  });

  it('keeps the account in play when the rep points at it', async () => {
    const r = await afterBriefing('What Telecommunications whispers do they have?');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('keeps the account in play when the rep names it', async () => {
    const r = await afterBriefing('What whispers do I have for Williams Collective in Telecommunications?');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });
});
