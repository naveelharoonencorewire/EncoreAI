import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// the model reads the group as a product and names no account
class GroupAcrossTheBook extends FakeLlmProvider {
  constructor(private readonly group: string) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'group_performance',
      groupView: 'concentration',
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: null, productName: this.group },
    };
  }
}

function pipeline(group: string): PipelineService {
  const llm = new GroupAcrossTheBook(group);
  return buildPipeline({ llm });
}

describe('a product group in the question is not taken for an account', () => {
  it('does not answer for an account whose name carries the group', async () => {
    // asked which account is most concentrated in WIRE, it must not answer for WIRE WORKS ELECTRIC with WIRE sales of $0
    const r = await pipeline('Williams').run(
      'w1',
      scopeFromToken('dana'),
      'Which account has the highest concentration in Williams? Quantify the concentration and sales.',
      'c1',
    );
    expect(r.resolvedCustId ?? null).toBeNull();
    expect(r.answer?.written ?? '').not.toContain('Williams Collective');
  });

  it('ranks the largest accounts in the group and says it is by spend rather than share', async () => {
    // their largest accounts inside a group is a view the book holds, and the share of each account's spend is not
    const r = await pipeline('Lighting').run(
      'w2',
      scopeFromToken('dana'),
      'Which account has the highest concentration in Lighting? Quantify the concentration and sales.',
      'c1',
    );
    expect(r.intent).toBe('portfolio');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('Williams Collective');
    expect(r.answer?.written ?? '').toContain('not by the share of their spend');
  });

  it('still answers for an account the rep names beside a group', async () => {
    class Named extends GroupAcrossTheBook {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return { ...c, entities: { ...c.entities, customerName: null, productName: 'lighting' } };
      }
    }
    const llm = new Named('lighting');
    const p = buildPipeline({ llm });
    const r = await p.run('w3', scopeFromToken('dana'), 'How concentrated is Williams Collective in lighting?', 'c1');
    expect(r.resolvedCustId).toBe(1);
  });
});
