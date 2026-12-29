import { describe, it, expect } from 'vitest';
import { RESEARCH_TOOL } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the typed path asks which source before searching a company they hold, and the spoken path must not drift from it

class StubProvider implements ResearchProvider {
  readonly seen: ResearchRequest[] = [];
  async look(req: ResearchRequest): Promise<ResearchResult> {
    this.seen.push(req);
    return { findings: [finding()], message: null };
  }
  async explain(): Promise<null> {
    return null;
  }
}

function finding(): ResearchFinding {
  return {
    claim: 'They opened a second line last spring.',
    tier: 'trade_press',
    sourceName: 'Trade press',
    url: 'https://example.com/one',
    publishedAt: null,
  } as unknown as ResearchFinding;
}

function service(research: ResearchProvider): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    research,
  );
}

const dana = scopeFromToken('dana');

function call(args: Record<string, unknown>, sessionId = 'v1') {
  return { sessionId, callId: 'c1', name: RESEARCH_TOOL, arguments: args };
}

describe('the spoken path puts the same choice as the typed one', () => {
  it.each(['where are they located?', 'who owns them?', 'when was the company founded?'])(
    'searches a specific published follow-up without asking for the source: %s',
    async (asked) => {
      const stub = new StubProvider();
      const svc = service(stub);
      await svc.executeToolCall(
        dana,
        {
          sessionId: 'switch',
          callId: 'sales',
          name: 'GetCustomerItems',
          arguments: { customerName: 'Williams Collective', asked: 'What are their top items?' },
        },
        'x0',
      );
      const out = await svc.executeToolCall(dana, call({ subject: 'Williams Collective', asked, specificQuestion: true }, 'switch'), 'x1');
      expect(out.result.outcome).not.toBe('clarify');
      expect(stub.seen).toHaveLength(1);
      expect(stub.seen[0].subject).toBe('Williams Collective');
      expect(stub.seen[0].focused).toBe(true);
    },
  );

  it('offers their figures before searching a company they hold', async () => {
    const stub = new StubProvider();
    const out = await service(stub).executeToolCall(
      dana,
      call({ subject: 'Williams Collective', asked: 'tell me about Williams Collective' }),
      'x1',
    );
    expect(out.result.outcome).toBe('clarify');
    expect(out.result.spoken).toContain('is one of your accounts');
    // nothing is searched for until the rep says which they wanted, or the wait is spent before the question is put
    expect(stub.seen).toHaveLength(0);
  });

  it('searches on the second call, so answering the question does not put it again', async () => {
    const stub = new StubProvider();
    const svc = service(stub);
    await svc.executeToolCall(dana, call({ subject: 'Williams Collective', asked: 'tell me about them' }), 'x2');
    const out = await svc.executeToolCall(dana, call({ subject: 'Williams Collective', asked: 'the published one' }), 'x3');
    expect(out.result.outcome).not.toBe('clarify');
    expect(stub.seen).toHaveLength(1);
  });

  it('goes straight out when the question already named the published record', async () => {
    const stub = new StubProvider();
    const out = await service(stub).executeToolCall(
      dana,
      call({ subject: 'Williams Collective', asked: 'any news about Williams Collective' }),
      'x4',
    );
    expect(out.result.outcome).not.toBe('clarify');
    expect(stub.seen).toHaveLength(1);
  });

  it('asks before the web for a company they do not hold, and goes out on a yes', async () => {
    const stub = new StubProvider();
    const svc = service(stub);
    const asked = await svc.executeToolCall(
      dana,
      call({ subject: 'Fictional Holdings PLC', asked: 'tell me about Fictional Holdings PLC' }),
      'x5',
    );
    expect(asked.result.outcome).toBe('clarify');
    expect(asked.result.spoken).toContain('Shall I look them up on the web?');
    expect(stub.seen).toHaveLength(0);
    const out = await svc.executeToolCall(dana, call({ subject: 'Fictional Holdings PLC', asked: 'yes', heard: 'yes' }), 'x5b');
    expect(out.result.outcome).not.toBe('clarify');
    expect(out.result.spoken).toContain("isn't one of your accounts");
  });

  it('keeps one session from answering the choice put in another', async () => {
    const stub = new StubProvider();
    const svc = service(stub);
    await svc.executeToolCall(dana, call({ subject: 'Williams Collective', asked: 'tell me about them' }, 'a'), 'x6');
    const other = await svc.executeToolCall(dana, call({ subject: 'Williams Collective', asked: 'tell me about them' }, 'b'), 'x7');
    expect(other.result.outcome).toBe('clarify');
  });
});

describe('the words the choice is read from reach the server', () => {
  it('declares the question as a parameter the model is told to always send', () => {
    const schema = buildRealtimeToolSchemas().find((s) => s.name === RESEARCH_TOOL);
    // without it the subject is all the server gets, and a name alone cannot say whether the rep already asked for news
    expect(schema?.parameters.properties.asked).toBeDefined();
    expect(schema?.parameters.properties.asked?.description).toContain('always send it');
  });
});
