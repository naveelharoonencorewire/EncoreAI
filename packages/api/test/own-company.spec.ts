import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { namesTheDistributor } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// the model takes the distributor's name as the customer, since it has no way to know it is the rep's own company
class NamesACustomer extends FakeLlmProvider {
  constructor(private readonly named: string) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'revenue_facts',
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: this.named },
    };
  }
}

function pipeline(named: string): PipelineService {
  const llm = new NamesACustomer(named);
  return buildPipeline({ llm });
}

describe('the rep naming their own company is not looked up as a customer', () => {
  it('says it is their own company and what it can rank across the book', async () => {
    // asked for United Electric Supply's revenue, a United Electric rep must not be told the account is outside their access
    const r = await pipeline('Demo Electric Supply').run(
      'o1',
      scopeFromToken('dana'),
      'Summarize three revenue opportunities and three risks for Demo Electric Supply.',
      'c1',
    );
    expect(r.answer?.written ?? '').toContain('Demo Electric Supply is your own company');
    expect(r.answer?.written ?? '').toContain('most opportunity');
    expect(r.answer?.written ?? '').not.toContain("couldn't find that account");
  });

  it('names a year past their data rather than leaving it unsaid', async () => {
    const r = await pipeline('Demo Electric Supply').run(
      'o2',
      scopeFromToken('dana'),
      'What was Demo Electric Supply revenue in calendar year 2030?',
      'c1',
    );
    expect(r.answer?.written ?? '').toContain('nothing for 2030');
  });

  it('answers how the whole book is moving when the question names their own company', async () => {
    const r = await pipeline('Demo Electric Supply').run(
      'o4',
      scopeFromToken('dana'),
      'At Demo Electric Supply, is my business growing or shrinking year over year?',
      'c1',
    );
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.written ?? '').not.toContain('is your own company');
  });

  it('ranks the largest accounts when the question names their own company', async () => {
    const r = await pipeline('Demo Electric Supply').run(
      'o5',
      scopeFromToken('dana'),
      'Who are the top accounts at Demo Electric Supply?',
      'c1',
    );
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.written ?? '').not.toContain('is your own company');
  });

  it('still answers for a customer of theirs', async () => {
    const r = await pipeline('Williams Collective').run('o3', scopeFromToken('dana'), 'What were Williams Collective sales?', 'c1');
    expect(r.resolvedCustId).toBe(1);
  });

  it('matches the name however it is written, and nothing looser', () => {
    expect(namesTheDistributor('united electric supply', 'United Electric Supply')).toBe(true);
    expect(namesTheDistributor('United Electric Supply, Inc.', 'United Electric Supply')).toBe(true);
    expect(namesTheDistributor('UNITED ELECTRICAL SE', 'United Electric Supply')).toBe(false);
    expect(namesTheDistributor('United', 'United Electric Supply')).toBe(false);
  });
});
