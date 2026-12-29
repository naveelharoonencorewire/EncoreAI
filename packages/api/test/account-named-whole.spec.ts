import { describe, it, expect } from 'vitest';
import type { CustomerRecord } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { buildTrace, IDENTITY_MISMATCH } from '../src/common/trace-payload';

// an account named whole in the words that is not the one resolved is confirmed before any figure is read

// one account's name is the start of another's, so a model that drops the last word names the wrong one
class OneNameInsideAnother extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const all = await super.listCustomers(ids);
    return all.map((c) => (c.custId === 184 ? { ...c, name: 'Hollis Partners West', aliases: [] } : c));
  }
}

// the live model can shorten a name it was given, so the classifier is stubbed to hand back the shorter one
class DropsTheLastWord extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const named = /Hollis Partners/.test(req.text) ? 'Hollis Partners' : c.entities.customerName;
    return { ...c, intent: /Hollis/.test(req.text) ? 'customer_briefing' : c.intent, entities: { ...c.entities, customerName: named } };
  }
}

function build(): PipelineService {
  const data = new OneNameInsideAnother();
  const cache = new CacheService();
  return new PipelineService(
    new ClassificationService(new DropsTheLastWord()),
    new EntityResolutionService(data, cache),
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new ConversationStateStore(),
  );
}

describe('an account named whole that the read did not land on', () => {
  it('asks to confirm the account named and reads no figure', async () => {
    const r = await build().run('whole-1', scopeFromToken('dana'), 'Give me a briefing on Hollis Partners West', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(['Hollis Partners West (Engineering)']);
    expect(r.tool).toBeNull();
    expect(r.spans.some((s) => s.stage === 'tool')).toBe(false);
    expect(r.spans.find((s) => s.status === 'error')?.detail).toContain(IDENTITY_MISMATCH);
  });

  it('answers the account confirmed', async () => {
    const pipeline = build();
    await pipeline.run('whole-2', scopeFromToken('dana'), 'Give me a briefing on Hollis Partners West', 'c1');
    const r = await pipeline.run('whole-2', scopeFromToken('dana'), 'yes', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Hollis Partners West');
  });

  it('answers straight away when the account named is the one resolved', async () => {
    const r = await build().run('whole-3', scopeFromToken('dana'), 'Give me a briefing on Hollis Partners', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Hollis Partners');
  });
});

describe('how the account was settled, in the trace metadata', () => {
  const trace = (details: Array<[string, string, string]>) =>
    buildTrace(
      {
        correlationId: 'c1',
        outcome: 'answered',
        channel: 'text',
        question: 'q',
        userId: 'dana',
        sessionId: 's1',
        spans: details.map(([stage, status, detail]) => ({
          correlationId: 'c1',
          stage: stage as never,
          startedAt: 0,
          durationMs: 0,
          status,
          detail,
        })),
        llmCalls: [],
      } as never,
      'metadata',
    ).metadata.customerIdentity;

  it('marks each way it was settled, and nothing when no account was', async () => {
    const pipeline = build();
    const named = await pipeline.run('whole-4', scopeFromToken('dana'), 'Give me a briefing on Hollis Partners', 'c1');
    expect(trace(named.spans.map((s) => [s.stage, s.status, s.detail ?? '']))).toBe('matched');
    const carried = await pipeline.run('whole-4', scopeFromToken('dana'), 'what about their pricing?', 'c2');
    expect(trace(carried.spans.map((s) => [s.stage, s.status, s.detail ?? '']))).toBe('inherited_or_resolved');
    const wrong = await build().run('whole-5', scopeFromToken('dana'), 'Give me a briefing on Hollis Partners West', 'c1');
    expect(trace(wrong.spans.map((s) => [s.stage, s.status, s.detail ?? '']))).toBe('mismatch');
    expect(trace([['classify', 'ok', 'intent small_talk']])).toBeNull();
  });
});
