import { describe, it, expect } from 'vitest';
import type { LlmProvider } from '../src/llm/llm.provider';
import { collectLlmCalls, recordLlmCall } from '../src/common/llm-call-log';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// wraps the offline fake so it reports calls the way the real provider does, proving the plumbing
class RecordingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();

  async classify(input: Parameters<LlmProvider['classify']>[0]) {
    const r = await this.inner.classify(input);
    recordLlmCall({
      stage: 'classify',
      provider: 'fake',
      model: 'fake-fast',
      temperature: 0,
      system: 'route',
      user: input.text,
      completion: JSON.stringify(r),
      promptTokens: 10,
      completionTokens: 2,
      totalTokens: 12,
      durationMs: 1,
      startedAt: Date.now(),
    });
    return r;
  }

  industry: LlmProvider['industry'] = async () => ({ spoken: 'x', written: 'x' });
  lineForApplication: LlmProvider['lineForApplication'] = async () => ({ application: null, groups: [] });

  recommend: LlmProvider['recommend'] = (i) => this.inner.recommend(i);

  async generate(input: Parameters<LlmProvider['generate']>[0]) {
    const r = await this.inner.generate(input);
    recordLlmCall({
      stage: 'answer_gen',
      provider: 'fake',
      model: 'fake-smart',
      temperature: 0.2,
      system: 'voice',
      user: input.bundle.customer.name,
      completion: r.written,
      promptTokens: 50,
      completionTokens: 30,
      totalTokens: 80,
      durationMs: 2,
      startedAt: Date.now(),
    });
    return r;
  }
}

function build(llm: LlmProvider): PipelineService {
  return buildPipeline({ llm });
}

describe('model calls made deep in the pipeline reach the trace', () => {
  it('collects both the classify and the answer call from one question', async () => {
    const r = await build(new RecordingLlm()).run('s1', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    expect(r.outcome).toBe('answered');
    // neither service was given a collector to pass along, which is the point of the AsyncLocalStorage seam
    expect(r.llmCalls.map((c) => c.stage)).toEqual(['classify', 'answer_gen']);
    expect(r.llmCalls[1].totalTokens).toBe(80);
  });

  it('records nothing when the provider does not report, and does not fail', async () => {
    const r = await build(new FakeLlmProvider()).run(
      's2',
      scopeFromToken('dana'),
      'What should I talk to Williams Collective about?',
      'c2',
    );
    expect(r.outcome).toBe('answered');
    expect(r.llmCalls).toEqual([]);
  });

  it('keeps the calls a failing question made before it fell over', async () => {
    const failAfterClassify: LlmProvider = {
      classify: async (input) => {
        const r = await new RecordingLlm().classify(input);
        return r;
      },
      industry: () => Promise.reject(new Error('openai 503')),
      lineForApplication: async () => ({ application: null, groups: [] }),
      recommend: () => Promise.reject(new Error('openai 503')),
      generate: () => Promise.reject(new Error('openai 503')),
    };
    // the data read after routing fails, since a failed answer writer now falls back to the rows in order and no longer ends the turn
    const data = new MockDataProvider();
    for (const key of Object.getOwnPropertyNames(MockDataProvider.prototype)) {
      if (key === 'constructor' || key === 'listCustomers') continue;
      (data as unknown as Record<string, unknown>)[key] = () => Promise.reject(new Error('database down'));
    }
    const pipeline = buildPipeline({ llm: failAfterClassify, data });
    const r = await pipeline.run('s3', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c3');
    expect(r.outcome).toBe('error');
    // the classify call still traces, so the trace shows how it routed before the answer step failed, which is the first thing to know about a failed run
    expect(r.llmCalls.map((c) => c.stage)).toEqual(['classify']);
  });

  it('keeps the classify call when the answer writer fails and the rows are served instead', async () => {
    const writerDown: LlmProvider = {
      classify: (input) => new RecordingLlm().classify(input),
      industry: () => Promise.reject(new Error('openai 503')),
      lineForApplication: async () => ({ application: null, groups: [] }),
      recommend: () => Promise.reject(new Error('openai 503')),
      generate: () => Promise.reject(new Error('openai 503')),
    };
    const r = await build(writerDown).run('s5', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c5');
    expect(r.outcome).toBe('answered');
    expect(r.llmCalls.map((c) => c.stage)).toEqual(['classify']);
  });

  it('does not leak calls between concurrent questions', async () => {
    // each request gets its own collector, so two reps in flight at once do not end up in each other's traces
    const pipeline = build(new RecordingLlm());
    const [a, b] = await Promise.all([
      pipeline.run('sA', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'cA'),
      pipeline.run('sB', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'cB'),
    ]);
    expect(a.llmCalls).toHaveLength(2);
    expect(b.llmCalls).toHaveLength(2);
  });

  it('is a no-op outside a collect scope, so tests and eval accumulate nothing', () => {
    expect(() =>
      recordLlmCall({
        stage: 'classify',
        provider: 'fake',
        model: 'm',
        temperature: 0,
        system: '',
        user: '',
        completion: '',
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        durationMs: 0,
        startedAt: 0,
      }),
    ).not.toThrow();
  });

  it('returns the inner result alongside the calls', async () => {
    const { result, calls } = await collectLlmCalls(async () => {
      recordLlmCall({
        stage: 'classify',
        provider: 'fake',
        model: 'm',
        temperature: 0,
        system: '',
        user: '',
        completion: '',
        promptTokens: null,
        completionTokens: null,
        totalTokens: null,
        durationMs: 0,
        startedAt: 0,
      });
      return 'done';
    });
    expect(result).toBe('done');
    expect(calls).toHaveLength(1);
  });
});
