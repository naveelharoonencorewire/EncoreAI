import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallResult } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked how one group is doing, the answer is that group and not the whole table, which is all a tool with no group argument can give

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(new EntityResolutionService(data, cache), router(data, cache), answers, new ValidationService());
}

function call(args: Record<string, unknown>): Promise<RealtimeToolCallResult> {
  return voice()
    .executeToolCall(
      scope,
      { sessionId: 's', callId: 'c1', name: 'GetProductGroupPerformance', arguments: { customerName: williams.name, ...args } },
      randomUUID(),
    )
    .then((r) => r.result);
}

describe('a question about one named product group', () => {
  it('answers about that group and no other', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'lighting' });
    expect(list.groups).toHaveLength(1);
    expect(list.groups[0].name).toBe('Lighting');
    expect(list.group).toBe('Lighting');
  });

  it('takes the name the rep says, not the name the column uses', async () => {
    // the matcher already drops a plural and reaches the whole phrase first, which is why enclosure finds Enclosures
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'plumbing supply' });
    expect(list.groups.map((g) => g.name)).toEqual(['Plumbing Supplies']);
  });

  it('names the group on screen rather than the whole table', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'lighting' });
    const written = answers.groupPerformance(list).written;
    expect(written).toContain('Lighting');
    expect(written).not.toContain('Plumbing Supplies');
  });

  it('says it out loud as one group', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'lighting' });
    const spoken = answers.groupPerformance(list).spoken;
    expect(spoken).toContain('Lighting');
    expect(spoken).not.toContain('Then ');
  });

  it('carries the direction when the question was about growth', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'growth', groupQuery: 'lighting' });
    expect(list.groups).toHaveLength(1);
    const answer = answers.groupPerformance(list);
    expect(answer.written).toContain('Lighting');
    expect(new ValidationService().validateGroupPerformance(answer, list).violations).toEqual([]);
  });

  it('declares no cap when it holds the one group that was asked for', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'lighting' });
    expect(list.partial).toBe(false);
  });

  // Fasteners is a line the distributor sells and this account buys none of, which is a finding in itself
  it('says plainly when the account buys none of a group the distributor sells', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'fasteners' });
    expect(list.groups).toEqual([]);
    expect(list.group).toBe('Fasteners');
    const said = answers.groupPerformance(list).written;
    expect(said).toContain('Fasteners');
    expect(said).not.toContain('Plumbing Supplies');
  });

  // the classifier echoes the words of the question into the product entity, so "what are their largest product groups" arrives carrying them
  it('ignores a name that is no product group at all and answers the table', async () => {
    for (const echo of ['product groups', 'categories', 'switchgear']) {
      const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: echo });
      expect(list.groups.length, echo).toBeGreaterThan(1);
      expect(list.group ?? null, echo).toBeNull();
    }
  });

  it('leaves a question with no group named answering the whole table', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups.length).toBeGreaterThan(1);
    expect(list.group ?? null).toBeNull();
  });
});

describe('the spoken path can ask about one group too', () => {
  it('offers the group on the tool the model can reach', () => {
    const schema = buildRealtimeToolSchemas().find((t) => t.name === 'GetProductGroupPerformance');
    expect(schema?.parameters.properties.productName).toBeDefined();
  });

  it('answers about the named group', async () => {
    const r = await call({ view: 'size', productName: 'lighting' });
    expect(r.outcome).toBe('answered');
    expect(r.written).toContain('Lighting');
    expect(r.written).not.toContain('Plumbing Supplies');
  });

  it('still answers the whole table when no group is named', async () => {
    const r = await call({ view: 'size' });
    expect(r.written).toContain('Plumbing Supplies');
  });
});
