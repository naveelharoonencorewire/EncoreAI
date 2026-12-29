import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// two fixture accounts are given names that start with the same two words, which a rep says on their own
class TwoOfOneStart extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) =>
      c.custId === 1
        ? { ...c, name: 'Power Solutions LLC', aliases: [] }
        : c.custId === 165
          ? { ...c, name: 'Power Solutions Pref', aliases: [] }
          : c,
    );
  }
}

// the model reads the two words as the trade and names no account
class ReadsItAsTrade extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (!/going on|happening/i.test(req.text)) return c;
    return { ...c, intent: 'industry_knowledge', requiresClarification: false, entities: { ...c.entities, customerName: null } };
  }
}

const scope = scopeFromToken('dana');

function run() {
  const p = pipeline({ llm: new ReadsItAsTrade(), data: new TwoOfOneStart() });
  return (id: string, text: string) => p.run('s1', scope, text, id);
}

describe('words that start several of their account names', () => {
  it('are found with the accounts they start, and a trade phrase is not', async () => {
    const r = new EntityResolutionService(new TwoOfOneStart(), new CacheService());
    const found = await r.accountsStartedBy('whats going on with power solutions', scope);
    expect(found?.words).toBe('power solutions');
    expect(found?.accounts.map((a) => a.name).sort()).toEqual(['Power Solutions LLC', 'Power Solutions Pref']);
    expect(await r.accountsStartedBy('whats going on with power cords', scope)).toBeNull();
  });

  it('ask which source rather than answering the trade', async () => {
    const r = await run()('p1', 'whats going on with power solutions');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(
      'Power Solutions LLC and Power Solutions Pref are your accounts. Do you want their figures, or what is published about power solutions?',
    );
  });

  // the pick resumes as "brief me on" the account, which the router sends to the visit brief (D-277)
  it('ask which account once their figures are chosen, and brief on the one picked', async () => {
    const ask = run();
    await ask('p1', 'whats going on with power solutions');
    const which = await ask('p2', 'their figures');
    expect(which.outcome).toBe('clarify');
    expect(which.clarificationOptions.join(' ')).toContain('Power Solutions LLC');
    expect(which.clarificationOptions.join(' ')).toContain('Power Solutions Pref');
    const picked = which.clarificationOptions.find((o) => o.startsWith('Power Solutions LLC')) ?? '';
    const r = await ask('p3', picked);
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('visit_brief');
    expect(r.resolvedCustId).toBe(1);
  });

  it('answer the trade once what is published is chosen', async () => {
    const ask = run();
    await ask('p1', 'whats going on with power solutions');
    const r = await ask('p2', 'what is published');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('industry_knowledge');
    expect(r.resolvedCustId).toBeNull();
  });

  it('are not asked about when the words already ask for what is published', async () => {
    const r = await run()('p1', 'whats happening with power solutions');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('industry_knowledge');
  });

  it('are not asked about when the words name the market', async () => {
    const r = await run()('p1', 'whats going on with the power solutions market');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('industry_knowledge');
  });
});
