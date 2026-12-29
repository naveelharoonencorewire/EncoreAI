import { describe, it, expect } from 'vitest';
import type { GenerateInput, LlmProvider } from '../src/llm/llm.provider';
import type { GeneratedAnswer } from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// pads an empty fact set into a confident sentence, which is what a real model does and the fake cannot show
class PaddingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  classify: LlmProvider['classify'] = (input) => this.inner.classify(input);
  industry: LlmProvider['industry'] = async () => ({ spoken: 'x', written: 'x' });
  lineForApplication: LlmProvider['lineForApplication'] = async () => ({ application: null, groups: [] });
  recommend: LlmProvider['recommend'] = (i) => this.inner.recommend(i);
  async generate(_input: GenerateInput): Promise<GeneratedAnswer> {
    const msg = 'The latest data shows significant insights for this account.';
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }
}

function build(llm: LlmProvider, data = new MockDataProvider()): PipelineService {
  return buildPipeline({ llm, data });
}

describe('a gated or empty feed never becomes a confident non-answer', () => {
  it('answers the no-answer line, not model padding, when the bundle is empty', async () => {
    const pipeline = build(new PaddingLlm());
    // without the Pricing feed the margin bundle comes back empty
    const r = await pipeline.run('s1', scopeFromToken('priya'), 'what is the gross margin on Williams Collective', 'c1');

    expect(r.outcome).toBe('not_found');
    expect(r.answer?.written).toBe("I don't have anything on Williams Collective for that.");
    expect(r.answer?.spoken).toBe("I don't have anything on Williams Collective for that.");
    // the padding must never reach the rep, in either form
    expect(JSON.stringify(r.answer)).not.toContain('significant insights');
    // and the model is not even asked, so no answer stage ran
    expect(r.spans.some((s) => s.stage === 'answer_gen')).toBe(false);
  });

  it('still lets a permitted feed through to the model', async () => {
    const pipeline = build(new FakeLlmProvider());
    const r = await pipeline.run('s2', scopeFromToken('dana'), 'what is the gross margin on Williams Collective', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('11.5%');
  });
});

describe('an outage is spoken, never thrown', () => {
  // stands in for the connection dropping, where every read rejects the way the driver does
  function deadDatabase(): MockDataProvider {
    const data = new MockDataProvider();
    const fail = (): never => {
      throw new Error('Failed to connect to db.internal:1433 in 15000ms');
    };
    for (const key of Object.getOwnPropertyNames(MockDataProvider.prototype)) {
      if (key === 'constructor') continue;
      (data as unknown as Record<string, unknown>)[key] = fail;
    }
    return data;
  }

  it('returns a speakable answer instead of propagating the connection error', async () => {
    const pipeline = build(new FakeLlmProvider(), deadDatabase());
    const r = await pipeline.run('s3', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c3');

    expect(r.outcome).toBe('error');
    expect(r.answer?.spoken).toBe("I can't reach the data right now. Try again in a moment.");
    // the rep is never shown the internal fault
    expect(JSON.stringify(r.answer)).not.toContain('db.internal');
  });

  it('keeps the partial trace, with the failure attributed to a stage', async () => {
    const pipeline = build(new FakeLlmProvider(), deadDatabase());
    const r = await pipeline.run('s4', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c4');

    const failed = r.spans.filter((s) => s.status === 'error');
    expect(failed).toHaveLength(1);
    // the kind of failure only, since the reason names the host and spans travel further than the log
    expect(failed[0]?.detail).not.toContain('db.internal');
    expect(failed[0]?.detail).toContain('the reason is in the server log');
    // classify succeeded before the data layer was touched, so it is still there
    expect(r.spans.some((s) => s.stage === 'classify' && s.status === 'ok')).toBe(true);
  });

  // one read held past its timeout must not lose the account, or every turn after it asks which customer
  it('keeps the account the rep named when the read after it fails', async () => {
    const data = new MockDataProvider();
    let down = true;
    for (const key of Object.getOwnPropertyNames(MockDataProvider.prototype)) {
      if (key === 'constructor' || key === 'listCustomers') continue;
      const real = (data as unknown as Record<string, (...a: unknown[]) => unknown>)[key].bind(data);
      (data as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => {
        if (down) throw new Error('Timeout: Request failed to complete in 20000ms');
        return real(...a);
      };
    }
    const pipeline = build(new FakeLlmProvider(), data);
    const scope = scopeFromToken('dana');
    const failed = await pipeline.run('s6', scope, 'What should I talk to Williams Collective about?', 'c6');
    expect(failed.outcome).toBe('error');
    down = false;
    const next = await pipeline.run('s6', scope, 'what about their orders', 'c7');
    expect(next.outcome).not.toBe('clarify');
    expect(next.resolvedCustId).toBe(1);
  });

  it('survives the model failing too, not just the database', async () => {
    const brokenLlm: LlmProvider = {
      classify: () => Promise.reject(new Error('openai 503')),
      industry: () => Promise.reject(new Error('openai 503')),
      lineForApplication: async () => ({ application: null, groups: [] }),
      recommend: () => Promise.reject(new Error('openai 503')),
      generate: () => Promise.reject(new Error('openai 503')),
    };
    const pipeline = build(brokenLlm);
    const r = await pipeline.run('s5', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c5');

    expect(r.outcome).toBe('error');
    expect(r.answer?.spoken).toContain("I can't reach the data right now");
  });
});
