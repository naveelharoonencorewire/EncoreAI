import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, webLookupQuestion } from '@nudge/shared';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

function service(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const llm = new FakeLlmProvider();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
  );
}

function req(name: string, customerName: string | null, category?: string): RealtimeToolCallRequest {
  return { sessionId: 's', callId: 'c1', name, arguments: { customerName, category } };
}

describe('realtime tool-call execution (the voice grounding boundary)', () => {
  it('grounds a ranked briefing for an in-scope account', async () => {
    const { result, spans } = await service().executeToolCall(
      scopeFromToken('priya'),
      req('GetCustomerBriefing', 'Williams Collective'),
      randomUUID(),
    );
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe('answered');
    expect(result.written).toContain('Williams Collective');
    expect(result.asOf).toBe('June 2025');
    // the same stage tape as the text pipeline, where classify, if it runs, is code reading the tool call and never a model
    expect(spans.map((s) => s.stage).filter((s) => s !== 'classify')).toEqual(['resolve', 'permission', 'tool', 'answer_gen', 'validate']);
  });

  it('strips a blocked category before the model can voice it (Priya, no Pricing)', async () => {
    const { result } = await service().executeToolCall(
      scopeFromToken('priya'),
      req('GetCustomerBriefing', 'Williams Collective'),
      randomUUID(),
    );
    expect(`${result.spoken}\n${result.written}`).not.toContain('11.5%');
  });

  it('lets an unrestricted user see the category (Dana sees pricing)', async () => {
    const { result } = await service().executeToolCall(
      scopeFromToken('dana'),
      req('GetWhispersByCategory', 'Williams Collective', 'Pricing'),
      randomUUID(),
    );
    expect(result.written).toContain('11.5%');
  });

  it('refuses a tool that is not on the approved list', async () => {
    const { result } = await service().executeToolCall(scopeFromToken('priya'), req('DropEverything', 'Williams Collective'), randomUUID());
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('unsupported');
  });

  it('refuses a category that is not in the taxonomy', async () => {
    const { result } = await service().executeToolCall(
      scopeFromToken('dana'),
      req('GetWhispersByCategory', 'Williams Collective', 'Payroll'),
      randomUUID(),
    );
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('unsupported');
  });

  it("will not resolve an account outside the caller's access", async () => {
    // this account is not in priya's territory
    const svc = service();
    const said = 'tell me about Singleton Company';
    const asked = await svc.executeToolCall(
      scopeFromToken('priya'),
      { ...req('GetCustomerBriefing', 'Singleton Company'), arguments: { customerName: 'Singleton Company', asked: said, heard: said } },
      randomUUID(),
    );
    expect(asked.result.written).toContain(webLookupQuestion('Singleton Company'));
    const { result } = await svc.executeToolCall(
      scopeFromToken('priya'),
      { ...req(ASK_TOOL, null), arguments: { asked: 'yes', heard: 'yes' } },
      randomUUID(),
    );
    // nothing of theirs is read for it; what is published is planned from, and said to be outside the book
    expect(result.figures.filter((f) => !/isn't one of your accounts/.test(f))).toEqual([]);
    expect(result.spoken).toMatch(/^Singleton Company isn't one of your accounts/);
  });

  it.each([false, true])('retains a chart clause spoken during the account lookup (clause tool call %s)', async (callsTool) => {
    const scope = scopeFromToken('dana');
    const data = new MockDataProvider();
    const cache = new CacheService();
    const resolver = new EntityResolutionService(data, cache);
    const resolve = resolver.resolve.bind(resolver);
    let started!: () => void, resume!: () => void;
    const entered = new Promise<void>((r) => {
      started = r;
    });
    const release = new Promise<void>((r) => {
      resume = r;
    });
    vi.spyOn(resolver, 'resolve').mockImplementationOnce(async (...args) => {
      started();
      await release;
      return resolve(...args);
    });
    const svc = new RealtimeService(
      resolver,
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
    );
    const words = 'Show monthly sales for account number 9999.';
    const clause = 'Over the last 12 months as a chart.';
    svc.noteUtterance(scope, 'split', 'user', words);
    const first = svc.executeToolCall(
      scope,
      {
        sessionId: 'split',
        callId: 'first',
        name: 'GetWhispersByCategory',
        arguments: { customerName: '99999', category: 'Monthly', heard: words },
      },
      'first',
    );
    await entered;
    const independent = await svc.executeToolCall(
      scope,
      {
        sessionId: 'other-conversation',
        callId: 'other',
        name: 'GetCustomerBriefing',
        arguments: { customerName: 'Williams Collective' },
      },
      'other',
    );
    expect(independent.result.outcome).toBe('answered');
    svc.noteUtterance(scope, 'split', 'user', clause);
    const continued = callsTool
      ? svc.executeToolCall(
          scope,
          {
            sessionId: 'split',
            callId: 'clause',
            name: 'AskNudge',
            arguments: { heard: clause },
          },
          'clause',
        )
      : null;
    resume();
    expect((await first).result.outcome).toBe('not_found');
    if (continued) expect((await continued).result.outcome).toBe('clarify');
    const correction = 'Sorry, it was actually for Williams Collective.';
    svc.noteUtterance(scope, 'split', 'user', correction);
    const next = await svc.executeToolCall(
      scope,
      {
        sessionId: 'split',
        callId: 'correct',
        name: 'AskNudge',
        arguments: { heard: correction },
      },
      'correct',
    );
    expect(next.custId).toBe(1);
    expect(next.result.chart?.points, JSON.stringify(next.result)).toHaveLength(12);
    expect(next.result.chart).toMatchObject({ period: 'July 2024 to June 2025', unit: 'money', source: expect.stringContaining('ledger') });
  });

  it('can answer the next call after a preceding call failed', async () => {
    const data = new MockDataProvider(),
      cache = new CacheService(),
      p = pipeline();
    vi.spyOn(p, 'run').mockRejectedValueOnce(new Error('unavailable'));
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
      undefined,
      undefined,
      undefined,
      p,
    );
    const first = svc.executeToolCall(scopeFromToken('dana'), req('GetCustomerBriefing', 'Williams Collective'), 'first');
    const next = svc.executeToolCall(scopeFromToken('dana'), req('GetCustomerBriefing', 'Williams Collective'), 'next');
    await expect(first).rejects.toThrow('unavailable');
    expect((await next).result.outcome).toBe('answered');
  });
});
