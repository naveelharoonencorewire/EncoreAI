import { describe, expect, it, vi } from 'vitest';
import { ABOUT_GREETING, ASK_TOOL, CAPABILITIES_ANSWER, GREETING, asksToStart } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { pipeline } from './support/pipeline';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { RealtimeService } from '../src/realtime/realtime.service';

const scope = scopeFromToken('dana');

describe('greetings and starter questions', () => {
  it.each([
    'hi',
    'hi nudge',
    'Hello, Nudge!',
    'hey there',
    'good morning',
    'good evening nudge',
    'good afternoon',
    'hi nudgy',
    'hello nudg',
    'hi udge',
    'hiii',
    'goodafternooon',
    'goodafternoon',
    'Udge, hiii!',
  ])('greets "%s" and offers selectable starters', async (text) => {
    const llm = new FakeLlmProvider();
    const pickAbout = vi.spyOn(llm, 'pickAbout');
    const classify = vi.spyOn(llm, 'classify');
    const r = await pipeline({ llm }).run('hello', scope, text, 'greeting');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toBe(GREETING);
    expect(r.clarificationOptions).toHaveLength(3);
    expect(r.clarificationOptions[0]).toBe('What can Nudge do?');
    expect(r.tool).toBeNull();
    expect(pickAbout).not.toHaveBeenCalled();
    expect(classify).not.toHaveBeenCalled();
  });

  it.each(['hi nudge', 'hi udge'])('allows a starter to be selected by number after "%s"', async (text) => {
    const p = pipeline();
    await p.run('greeting-option', scope, text, 'g1');
    const r = await p.run('greeting-option', scope, 'option 1', 'g2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toBe(CAPABILITIES_ANSWER);
  });

  it.each([
    'hi nudge, what are my largest accounts?',
    'hello, what are their orders?',
    'start with their biggest group',
    'hi udge, show me my top accounts',
    'goodafternooon, can you tell me a joke?',
    'hello nudgy lighting',
    'udge',
    'hiii voltage',
  ])('does not swallow a real question: %s', (text) => {
    expect(asksToStart(text)).toBe(false);
  });

  it('still answers a business question after an informal greeting', async () => {
    const r = await pipeline().run('greeting-business', scope, 'hi udge, what are my largest accounts?', 'g');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('your largest accounts by sales');
  });

  it('still returns a chart after an elongated greeting', async () => {
    const r = await pipeline().run('greeting-chart', scope, 'hiii, show monthly sales for Williams Collective as a chart', 'g');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.chart).toBeDefined();
  });

  it.each(["what's good nudge", 'yo, how goes it?', 'greetings and salutations'])(
    'uses the existing welcome when the classifier recognizes "%s"',
    async (text) => {
      const llm = new FakeLlmProvider();
      const classify = llm.classify.bind(llm);
      const classifySpy = vi.spyOn(llm, 'classify').mockImplementation(async (input) => ({
        ...(await classify(input)),
        intent: 'unsupported_request',
        greetingOnly: true,
      }));
      const answer = await pipeline({ llm }).run('semantic-greeting', scope, text, 'g');
      expect(classifySpy).toHaveBeenCalledOnce();
      expect(answer.outcome).toBe('answered');
      expect(answer.intent).toBe('conversation');
      expect(answer.answer?.written).toBe(GREETING);
      expect(answer.clarificationOptions).toHaveLength(3);
      expect(answer.tool).toBeNull();
    },
  );

  it('keeps a business route even if the classifier also flags a greeting', async () => {
    const llm = new FakeLlmProvider();
    const classify = llm.classify.bind(llm);
    vi.spyOn(llm, 'classify').mockImplementation(async (input) => ({ ...(await classify(input)), greetingOnly: true }));
    const answer = await pipeline({ llm }).run('greeting-and-work', scope, "what's good nudge, what are my largest accounts?", 'g');
    expect(answer.outcome).toBe('answered');
    expect(answer.answer?.written).toContain('your largest accounts by sales');
  });

  it('uses the same welcome when the product selector recognizes a greeting aimed at Nudge', async () => {
    const llm = new FakeLlmProvider();
    const pickAbout = vi.spyOn(llm, 'pickAbout').mockResolvedValue(ABOUT_GREETING);
    const classify = vi.spyOn(llm, 'classify');
    const answer = await pipeline({ llm }).run('greeting-via-product-selector', scope, "what's good nudge", 'g');
    expect(pickAbout).toHaveBeenCalledWith("what's good nudge");
    expect(classify).not.toHaveBeenCalled();
    expect(answer.outcome).toBe('answered');
    expect(answer.answer?.written).toBe(GREETING);
    expect(answer.clarificationOptions).toHaveLength(3);
    expect(answer.tool).toBeNull();
  });

  it('keeps the refusal guard for a business request mislabeled as a greeting', async () => {
    const llm = new FakeLlmProvider();
    const classify = llm.classify.bind(llm);
    vi.spyOn(llm, 'classify').mockImplementation(async (input) => ({
      ...(await classify(input)),
      intent: 'unsupported_request',
      greetingOnly: true,
    }));
    const answer = await pipeline({ llm }).run('greeting-guard', scope, "what's good nudge, what are my largest accounts?", 'g');
    expect(answer.outcome).toBe('answered');
    expect(answer.answer?.written).toContain('your largest accounts by sales');
  });

  it.each(['hi nudge', 'hello nudg'])('returns the greeting and choices for "%s" through the voice tool', async (text) => {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const llm = new FakeLlmProvider();
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      new SalesToolRouter(data, cache),
      new AnswerGenerationService(llm),
      new ValidationService(),
    );
    const out = await svc.executeToolCall(
      scope,
      { sessionId: 'voice-hello', callId: 'c', name: ASK_TOOL, arguments: { heard: text } },
      'g',
    );
    expect(out.result.spoken).toBe(GREETING);
    expect(out.result.clarificationOptions).toHaveLength(3);
  });
});
