import { describe, it, expect, vi, afterEach } from 'vitest';
import { Logger } from '@nestjs/common';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the rows in order are already the answer a failed check gets, so a writer that fails outright gets the same, and the outage line is not needed

class WriterDown extends FakeLlmProvider {
  override async generate(): Promise<never> {
    throw new Error('OpenAI request failed: 503 upstream unavailable');
  }
  override async callPrep(): Promise<never> {
    throw new Error('OpenAI request failed: 503 upstream unavailable');
  }
}

afterEach(() => vi.restoreAllMocks());

describe('the answer writer failing on a briefing', () => {
  it('serves the briefing from its rows in order, and marks the fallback', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const r = await pipeline({ answerLlm: new WriterDown() }).run('w1', scopeFromToken('dana'), 'Brief me on Williams Collective', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain("I can't reach the data right now");
    expect(r.answer?.written).toContain('Williams Collective');
    expect(r.spans.some((s) => s.stage === 'answer_gen' && s.status === 'fallback')).toBe(true);
  });

  it('falls back to the briefing when the call preparation writer fails', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const r = await pipeline({ answerLlm: new WriterDown() }).run(
      'w2',
      scopeFromToken('dana'),
      'Give me three questions to ask Williams Collective on my next call and three actions to take afterward',
      'c2',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain("I can't reach the data right now");
    expect(r.spans.some((s) => s.status === 'fallback' && (s.detail ?? '').startsWith('the call preparation writer failed'))).toBe(true);
  });
});
