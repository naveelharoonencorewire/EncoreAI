import { describe, expect, it, vi } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { router } from './support/pipeline';

// returns asked over two months are read over two months, not six

function service(): { realtime: RealtimeService; returns: ReturnType<typeof vi.spyOn> } {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const tools = router(data, cache);
  const returns = vi.spyOn(tools, 'runReturns');
  const realtime = new RealtimeService(
    new EntityResolutionService(data, cache),
    tools,
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
  return { realtime, returns };
}

const call = (name: string, args: Record<string, string>): RealtimeToolCallRequest =>
  ({ callId: 'c1', sessionId: 's1', name, arguments: args }) as unknown as RealtimeToolCallRequest;

describe('returns over a counted period, out loud', () => {
  it('cuts the months the rep asked for rather than the nearest window', async () => {
    const { realtime, returns } = service();
    await realtime.executeToolCall(
      scopeFromToken('dana'),
      call('GetCustomerReturns', {
        customerName: 'Williams Collective',
        period: 'last_6_months',
        asked: 'how many returns have they had in the last two months',
      }),
      'c1',
    );
    const req = returns.mock.calls[0][0] as { days?: number | null; said?: string | null };
    expect(req.days).toBe(60);
    expect(req.said).toBe('the last 2 months');
  });

  it('leaves the window alone when the rep named no count', async () => {
    const { realtime, returns } = service();
    await realtime.executeToolCall(
      scopeFromToken('dana'),
      call('GetCustomerReturns', { customerName: 'Williams Collective', period: 'last_month', asked: 'how many returns have they had' }),
      'c1',
    );
    const req = returns.mock.calls[0][0] as { days?: number | null; window?: string | null };
    expect(req.days).toBeNull();
    expect(req.window).toBe('last_month');
  });

  // the words are the only way a count of months reaches the tool, and the schema is what makes the model send them
  it('asks the model for the words the rep used on the returns tool', () => {
    const schema = buildRealtimeToolSchemas().find((s) => s.name === 'GetCustomerReturns');
    expect(schema?.parameters.properties.asked).toBeDefined();
  });
});
