import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, IntentName, MetricFact } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// reads a turn needs that depend only on the account start together, with none waiting for the one before

function asLive(intent: IntentName): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return { ...c, intent, requiresClarification: false, entities: { ...c.entities, customerName: 'Williams Collective' } };
    }
  })();
}

describe('independent reads in one turn', () => {
  it('reads the trend and what moved by group at once', async () => {
    let driftStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => (driftStarted = resolve));
    let overlapped = false;
    const data = new (class extends MockDataProvider {
      override async getTrend(custId: number): Promise<MetricFact[]> {
        // the trend waits for the group read to begin, which it only does while the trend is still in flight if the two run together
        overlapped = await Promise.race([started.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 300))]);
        return super.getTrend(custId);
      }
      override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
        driftStarted();
        return super.getGroupPerformance(custId);
      }
    })();
    const r = await pipeline({ data, llm: asLive('trend_facts') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      "how is Williams Collective trending, and what's changed?",
      'c1',
    );
    expect(r.tool).toBe('GetCustomerTrend');
    expect(overlapped).toBe(true);
    expect(r.spans.filter((s) => s.stage === 'tool')).toHaveLength(1);
  });

  it('reads the scorecard and the profit for the biggest concern under one span', async () => {
    const r = await pipeline({ llm: asLive('revenue_facts') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      "what's the biggest concern with Williams Collective?",
      'c1',
    );
    expect(r.tool).toBe('GetAccountScorecard');
    expect(r.spans.filter((s) => s.stage === 'tool')).toHaveLength(1);
  });
});
