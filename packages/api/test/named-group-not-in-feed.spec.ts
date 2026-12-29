import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// a group none of the feed is about serves the whole feed, and the rep is told so, or every whisper would read as that group's

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

class AsksAboutAGroup extends FakeLlmProvider {
  constructor(private readonly group: string) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'revenue',
      recommendedTool: 'GetWhispersByCategory',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: 'Williams Collective', productName: this.group },
    };
  }
}

const ask = (group: string): ReturnType<ReturnType<typeof pipeline>['run']> =>
  pipeline({ llm: new AsksAboutAGroup(group) }).run(
    randomUUID(),
    scope,
    `What are the revenue whispers on ${group} for Williams Collective?`,
    'c1',
  );

describe('a named group the feed says nothing about', () => {
  it('is marked on the bundle only when the whole feed was served in its place', async () => {
    const r = router();
    const missed = await r.run({
      tool: 'GetWhispersByCategory',
      customer: williams,
      category: 'Revenue',
      scope,
      groupQuery: 'Cleaning Equipment',
    });
    expect(missed.groupMissed).toBe('Cleaning Equipment');
    const found = await r.run({ tool: 'GetWhispersByCategory', customer: williams, category: 'Revenue', scope, groupQuery: 'Electronics' });
    expect(found.groupMissed).toBeUndefined();
    const none = await r.run({ tool: 'GetWhispersByCategory', customer: williams, category: 'Revenue', scope });
    expect(none.groupMissed).toBeUndefined();
  });

  it('tells the rep the group had none before the whole feed', async () => {
    const r = await ask('Cleaning Equipment');
    expect(r.outcome).toBe('answered');
    const line = "None of Williams Collective's revenue opportunity whispers are about Cleaning Equipment, so here are all of them.";
    expect(r.answer?.written ?? '').toContain(line);
    expect(r.answer?.spoken.startsWith(line)).toBe(true);
  });

  it('says nothing of the kind when the group is in the feed', async () => {
    const r = await ask('Electronics');
    expect(r.answer?.written ?? '').not.toContain('so here are all of them');
  });
});
