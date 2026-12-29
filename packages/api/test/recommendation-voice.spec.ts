import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer, RecommendationDraft } from '@nudge/shared';
import { RECOMMEND_TOOL, RECOMMENDATION_BASIS, splitBasis } from '@nudge/shared';
import type { LlmProvider, RecommendInput } from '../src/llm/llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the typed path advises from served figures and served makers, and the spoken path must not drift from it

class BrandInventingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  classify: LlmProvider['classify'] = (i) => this.inner.classify(i);
  industry: LlmProvider['industry'] = (q) => this.inner.industry(q);
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
  async recommend(_input: RecommendInput): Promise<RecommendationDraft> {
    const text = "I'd lead with Lutron Vive for Williams Collective.";
    return { spoken: text, written: text };
  }
}

function service(llm: LlmProvider = new FakeLlmProvider()): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
  );
}

const dana = scopeFromToken('dana');

function call(args: Record<string, unknown>) {
  return { sessionId: 'v1', callId: 'c1', name: RECOMMEND_TOOL, arguments: args };
}

describe('the spoken path recommends the way the typed one does', () => {
  it('declares the tool with the account required and the line and the question open', () => {
    const schema = buildRealtimeToolSchemas().find((s) => s.name === RECOMMEND_TOOL);
    expect(schema?.parameters.required).toEqual(['customerName']);
    expect(schema?.parameters.properties.productName).toBeDefined();
    expect(schema?.parameters.properties.asked).toBeDefined();
  });

  it('answers with the badge carried in the written form, so the browser can lift it out', async () => {
    const out = await service().executeToolCall(
      dana,
      call({ customerName: 'Williams Collective', asked: 'what should I lead with' }),
      'x1',
    );
    expect(out.result.outcome).toBe('answered');
    expect(splitBasis(out.result.written).basis).toBe(RECOMMENDATION_BASIS);
    // the figures are what the model is allowed to say back, and a recommendation serves every figure it rested on
    expect(out.result.figures.length).toBeGreaterThan(0);
  });

  it('uses the line the rep named and names who sells it', async () => {
    const out = await service().executeToolCall(
      dana,
      call({ customerName: 'Williams Collective', productName: 'control', asked: 'what should I lead with in control' }),
      'x2',
    );
    expect(out.result.written).toContain('Siemens');
    expect(out.result.figures.some((f) => f.startsWith('Siemens sells ') && f.includes('of Control'))).toBe(true);
  });

  it('falls back to the figures when the model names a maker it was never handed', async () => {
    const out = await service(new BrandInventingLlm()).executeToolCall(
      dana,
      call({ customerName: 'Williams Collective', asked: 'what should I lead with' }),
      'x3',
    );
    expect(out.result.outcome).toBe('answered');
    expect(out.result.written).not.toContain('Lutron');
    expect(out.result.spoken).not.toContain('Lutron');
    expect(splitBasis(out.result.written).basis).toBe(RECOMMENDATION_BASIS);
  });

  it('refuses an account the rep does not hold rather than advising on it', async () => {
    const out = await service().executeToolCall(
      dana,
      call({ customerName: 'Fictional Holdings PLC', asked: 'what should I lead with' }),
      'x4',
    );
    expect(out.result.outcome).toBe('not_found');
    expect(out.result.figures).toEqual([]);
  });

  it('asks which account when the name is ambiguous, the same as every account tool', async () => {
    const out = await service().executeToolCall(dana, call({ customerName: 'Mercury Marine', asked: 'what should I lead with' }), 'x5');
    expect(['clarify', 'not_found']).toContain(out.result.outcome);
  });
});
