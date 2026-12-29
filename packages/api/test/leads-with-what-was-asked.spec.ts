import { describe, it, expect } from 'vitest';
import type { Classification, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

function pipelineAs(intent: IntentName): PipelineService {
  class As extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return {
        ...c,
        intent,
        entities: { ...c.entities, customerName: 'Williams Collective' },
        requiresClarification: false,
      } as Classification;
    }
  }
  return pipeline({ classifierLlm: new As() });
}

describe('what accounts like them pay', () => {
  it('leads with the items against their peers, then where the price is short', async () => {
    const r = await pipelineAs('pricing_risk').run(
      'p1',
      scopeFromToken('dana'),
      'What do similar customers pay at Williams Collective?',
      'c1',
    );
    const rows = (r.answer?.written ?? '').split('\n');
    expect(rows[0]).toBe('## Williams Collective - what accounts like them earn on the same items');
    expect(rows[1]).toBe('Items where accounts like them typically earn more:');
    expect(rows).toContain('Where the price is short:');
    expect(r.answer?.spoken).toMatch(/accounts like them earn more/);
  });

  it('still leads with the shortfall when asked where they are priced too low', async () => {
    const r = await pipelineAs('pricing_risk').run(
      'p2',
      scopeFromToken('dana'),
      'Where am I priced too low with Williams Collective?',
      'c1',
    );
    expect((r.answer?.written ?? '').split('\n')[0]).toBe('## Williams Collective - where the price is short');
  });
});

describe('cost, margin and the range of items beside a group', () => {
  it('gives each of the largest groups its cost, gross profit, margin and different items bought where asked', async () => {
    const r = await pipelineAs('group_performance').run(
      'g1',
      scopeFromToken('dana'),
      'What are my largest product groups with Williams Collective? Sales, cost and gross margin. Range of items within a group.',
      'c1',
    );
    const row = (r.answer?.written ?? '').split('\n').find((l) => l.startsWith('- Plumbing Supplies'));
    expect(row).toMatch(/Sales \$600,000, Cost \$480,000, Gross profit \$120,000, Gross margin 20\.0%, Different items bought \d/);
  });

  it('keeps the size reading to sales where only the largest are asked', async () => {
    const r = await pipelineAs('group_performance').run(
      'g2',
      scopeFromToken('dana'),
      'What are my largest product groups with Williams Collective?',
      'c1',
    );
    const row = (r.answer?.written ?? '').split('\n').find((l) => l.startsWith('- Plumbing Supplies'));
    expect(row).toBe('- Plumbing Supplies - Sales $600,000');
  });
});

describe('what is not on an agreement that should be', () => {
  it('leads with the items bought with no agreement price, under the heading', async () => {
    const r = await pipelineAs('price_method').run(
      's1',
      scopeFromToken('dana'),
      "What's not on a SPA that should be for Williams Collective?",
      'c1',
    );
    const rows = (r.answer?.written ?? '').split('\n');
    expect(rows[0]).toMatch(/^## Williams Collective/);
    expect(rows[1]).toBe('Bought over the last year with no agreement price against them:');
    expect(r.answer?.spoken).toMatch(/no agreement price against them are on your screen/);
  });

  it('keeps the split first when asked whether the agreement is right', async () => {
    const r = await pipelineAs('price_method').run('s2', scopeFromToken('dana'), 'Is my SPA correct for Williams Collective?', 'c1');
    const rows = (r.answer?.written ?? '').split('\n');
    expect(rows[1]).not.toBe('Bought over the last year with no agreement price against them:');
    expect(rows).toContain('Bought over the last year with no agreement price against them:');
  });
});

describe('sales over listed periods split by group and item, asked out loud', () => {
  const ASKED =
    'What were my sales to Williams Collective in the last month, quarter, six months, year to date, year and two years, by product group and by sku?';

  it('carries the tables apart for the screen and keeps them out of what the spoken model reads', async () => {
    const r = await pipelineAs('period_sales').run('v1', scopeFromToken('dana'), ASKED, 'c1', undefined, { asked: ASKED });
    expect(r.onScreen).toContain('| Product group | Last month |');
    expect(r.answer?.written).not.toContain('| Product group |');
    expect(r.answer?.spoken).toMatch(/is on your screen\.$/);
  });

  it('typed, lays the tables out under the total and sends nothing apart', async () => {
    const r = await pipelineAs('period_sales').run('v2', scopeFromToken('dana'), ASKED, 'c1');
    expect(r.onScreen ?? null).toBeNull();
    expect(r.answer?.written).toContain('| Product group | Last month |');
  });
});
