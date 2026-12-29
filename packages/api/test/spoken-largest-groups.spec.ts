import { describe, it, expect } from 'vitest';
import { INDUSTRY_TOOL, RESEARCH_TOOL } from '@nudge/shared';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { SPOKEN_CASES } from '../eval/spoken-routing-cases';
import { RealtimeService } from '../src/realtime/realtime.service';
import { toClassification } from '../src/realtime/voice-turn';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the spoken model sends "their largest product groups" to the tool that only names groups, so the server answers it from the figures per group

function service(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

const dana = scopeFromToken('dana');

const names = (heard: string, filter?: string, name = 'GetCustomerProductGroups'): RealtimeToolCallRequest =>
  ({
    sessionId: 'groups',
    callId: 'c1',
    name,
    arguments: { customerName: 'Hollis Partners', heard, ...(filter ? { filter } : {}) },
  }) as RealtimeToolCallRequest;

describe('the largest product groups reached through the names tool or the briefing', () => {
  it.each([
    'what are their largest product groups',
    'what are Hollis Partners largest product groups',
    'what are their biggest categories',
    'which are their top product lines',
    'their best selling groups',
  ])('is answered with the figures per group for "%s"', (heard) => {
    const c = toClassification(names(heard, 'buying'), heard);
    expect(c?.intent).toBe('group_performance');
    expect(c?.groupView).toBe('size');
    expect(c?.groupFilter).toBeUndefined();
  });

  it.each([
    'what are the potential product groups',
    'what are the largest potential product groups',
    "which are the biggest groups they aren't buying",
    'what are the largest gaps in their product groups',
    'which product groups do they buy',
  ])('keeps naming groups for "%s"', (heard) => {
    expect(toClassification(names(heard, 'gap'), heard)?.intent).toBe('product_groups');
  });

  it('is answered with the figures per group when the briefing tool is called for it', () => {
    const heard = 'what are their largest product groups';
    expect(toClassification(names(heard, undefined, 'GetCustomerBriefing'), heard)?.intent).toBe('group_performance');
  });

  it.each(['brief me on their largest product groups before my meeting', 'tell me about Hollis Partners and their top product lines'])(
    'keeps the briefing when the words ask for one, "%s"',
    (heard) => {
      expect(toClassification(names(heard, undefined, 'GetCustomerBriefing'), heard)?.intent).toBe('customer_briefing');
    },
  );

  it('leaves every other account tool alone', () => {
    const heard = 'what are their largest product groups';
    expect(toClassification(names(heard, undefined, 'GetRevenueSummary'), heard)?.intent).toBe('revenue_facts');
  });

  it('serves the figures tool through the whole spoken path', async () => {
    const out = await service().executeToolCall(dana, names('what are their largest product groups'), 'g1');
    expect(out.served).toBe('GetProductGroupPerformance');
    expect(out.result.outcome).toBe('answered');
  });

  it('still serves the names tool when the rep asks which groups they could buy', async () => {
    const out = await service().executeToolCall(dana, names('what are the potential product groups', 'gap'), 'g2');
    expect(out.served).toBe('GetCustomerProductGroups');
  });
});

const TOPIC_TOOLS = new Set([RESEARCH_TOOL, INDUSTRY_TOOL]);

const call = (name: string, asked: string): RealtimeToolCallRequest =>
  ({
    sessionId: `served-${name}`,
    callId: 'c1',
    name,
    arguments: TOPIC_TOOLS.has(name) ? { subject: asked, asked, heard: asked } : { customerName: 'Hollis Partners', heard: asked },
  }) as RealtimeToolCallRequest;

describe('a spoken routing case the eval passes on the tool the server corrects', () => {
  const covered = SPOKEN_CASES.filter((c) => c.orServed);

  it('has the cases it is meant to have', () => {
    expect(covered.map((c) => c.orServed?.join('+')).sort()).toEqual([
      'GetCustomerProductGroups+GetCustomerBriefing',
      'GetCustomerProductGroups+GetCustomerBriefing',
      'GetPeriodSales',
      RESEARCH_TOOL,
      RESEARCH_TOOL,
      RESEARCH_TOOL,
    ]);
  });

  it.each(covered.flatMap((c) => (c.orServed ?? []).map((tool) => [c.asked, tool, c] as const)))(
    'answers "%s" from %s as from the wanted tool',
    async (_, tool, c) => {
      const wanted = await service().executeToolCall(dana, call(c.want, c.asked), 'w');
      const instead = await service().executeToolCall(dana, call(tool, c.asked), 'i');
      // the intent label can differ, since a payback answered from the trade still passed through the research turn, but the rep hears the same answer
      expect(wanted.result.outcome).toBe('answered');
      expect({ served: instead.served, outcome: instead.result.outcome, spoken: instead.result.spoken }).toEqual({
        served: wanted.served,
        outcome: wanted.result.outcome,
        spoken: wanted.result.spoken,
      });
    },
  );
});
