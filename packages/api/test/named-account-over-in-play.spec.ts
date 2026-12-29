import { describe, it, expect } from 'vitest';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';

// the live model reads an account named like a person as someone at the account in play, and hands that account back
class InPlayEcho extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const inPlay = req.state?.activeCustomer?.name ?? null;
    if (!inPlay) return c;
    const intent = /\bbrief\b/i.test(req.text) ? 'customer_briefing' : 'revenue_facts';
    return { ...c, intent, requiresClarification: false, entities: { ...c.entities, customerName: inPlay } };
  }
}

// an account carrying a person's name has no company word for the outside-the-book reading to catch
class PersonNamed extends MockDataProvider {
  override async listCustomers(custIds: number[]): Promise<CustomerRecord[]> {
    const all = await super.listCustomers(custIds);
    return all.map((c) =>
      c.custId === 165
        ? { ...c, name: 'AVERY HOLLISTER', aliases: [] }
        : c.custId === 184
          ? { ...c, name: 'WILLIAMS POWER CONTR', aliases: [] }
          : c,
    );
  }
}

function pipeline(): PipelineService {
  return buildPipeline({ llm: new InPlayEcho(), data: new PersonNamed() });
}

describe('an account named whole in the words beats the one in play', () => {
  it('briefs the account named, not the one the model handed back', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const first = await p.run('named', s, "What were Williams Collective's sales last year?", 'c1');
    expect(first.resolvedCustomerName).toBe('Williams Collective');
    const r = await p.run('named', s, 'Brief me on AVERY HOLLISTER before my meeting', 'c2');
    expect(r.resolvedCustomerName).toBe('AVERY HOLLISTER');
    expect(r.answer?.written ?? '').not.toContain('Williams Collective');
  });

  it('answers a figure question about the account named', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('figures', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('figures', s, 'What is the revenue for AVERY HOLLISTER?', 'c2');
    expect(r.resolvedCustomerName).toBe('AVERY HOLLISTER');
  });

  it('answers rather than asking whether the account in play was meant', async () => {
    class AsksBack extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        const inPlay = req.state?.activeCustomer?.name ?? null;
        if (!inPlay) return c;
        const q = `Do you mean revenue for ${inPlay}, or are you asking about a different customer named AVERY HOLLISTER?`;
        return {
          ...c,
          intent: 'clarification_required',
          requiresClarification: true,
          clarificationQuestion: q,
          entities: { ...c.entities, customerName: inPlay },
        };
      }
    }
    const p = buildPipeline({ llm: new AsksBack(), data: new PersonNamed() });
    const s = scopeFromToken('dana');
    await p.run('asks', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('asks', s, 'What is the revenue for AVERY HOLLISTER?', 'c2');
    expect(r.outcome).not.toBe('clarify');
    expect(r.resolvedCustomerName).toBe('AVERY HOLLISTER');
  });

  it('briefs the account named rather than searching the web for it', async () => {
    class Searches extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        const inPlay = req.state?.activeCustomer?.name ?? null;
        if (!inPlay) return { ...c, intent: 'customer_briefing', requiresClarification: false };
        return {
          ...c,
          intent: 'research',
          researchSubject: 'AVERY HOLLISTER',
          researchNeeds: 'people',
          requiresClarification: false,
          entities: { ...c.entities, customerName: inPlay },
        };
      }
    }
    const p = buildPipeline({ llm: new Searches(), data: new PersonNamed() });
    const s = scopeFromToken('dana');
    await p.run('web', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('web', s, 'Brief me on AVERY HOLLISTER before my meeting', 'c2');
    expect(r.intent).toBe('customer_briefing');
    expect(r.resolvedCustomerName).toBe('AVERY HOLLISTER');
  });

  it('answers another account that shares a word with the one in play', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('shared', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('shared', s, 'Provide sales data for WILLIAMS POWER CONTR for last month', 'c2');
    expect(r.resolvedCustomerName).toBe('WILLIAMS POWER CONTR');
  });

  it('keeps the account in play when the words name no other', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('kept', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('kept', s, 'Brief me on them before my meeting', 'c2');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });
});
