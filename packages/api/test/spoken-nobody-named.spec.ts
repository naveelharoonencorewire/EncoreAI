import { describe, it, expect } from 'vitest';
import { RECOMMEND_TOOL, nameIsNobody } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the guard against asking which customer here is in the classifier, which the spoken path never runs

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

function call(name: string, args: Record<string, unknown>) {
  return { sessionId: 'v1', callId: 'c1', name, arguments: args };
}

describe('a spoken question about a customer nobody has named', () => {
  it('reads a party to a sale in the account slot as nobody, with or without the word in front of it', () => {
    expect(nameIsNobody('My customer')).toBe(true);
    expect(nameIsNobody('potential customer')).toBe(true);
    expect(nameIsNobody('maintenance team')).toBe(true);
    expect(nameIsNobody('a contractor')).toBe(true);
    expect(nameIsNobody('my machine builder')).toBe(true);
    // what the model puts in the slot when the rep says "my customer"
    expect(nameIsNobody('their customer')).toBe(true);
  });

  it('leaves a real name alone, however it is written, so a misheard account is still reported as missing', () => {
    expect(nameIsNobody('Williams Collective')).toBe(false);
    expect(nameIsNobody('Fictional Holdings PLC')).toBe(false);
    expect(nameIsNobody('Customer First Supply')).toBe(false);
    expect(nameIsNobody('')).toBe(false);
  });

  it('answers the recommendation from the trade rather than saying the account cannot be found', async () => {
    const out = await service().executeToolCall(
      dana,
      call(RECOMMEND_TOOL, {
        customerName: 'My customer',
        asked: 'My customer says their maintenance team is replacing too many motors. What should I be recommending?',
      }),
      'n1',
    );
    expect(out.result.ok).toBe(true);
    expect(out.result.refused).toBe(false);
    expect(out.result.outcome).toBe('answered');
    expect(out.result.spoken.toLowerCase()).not.toContain('find that account');
  });

  it('answers from the trade on the name slot alone, since the question is optional on that tool', async () => {
    const out = await service().executeToolCall(dana, call(RECOMMEND_TOOL, { customerName: 'potential customer' }), 'n2');
    expect(out.result.ok).toBe(true);
    expect(out.result.outcome).toBe('answered');
  });

  it('still reports a named account that is not theirs as one it cannot find', async () => {
    const out = await service().executeToolCall(
      dana,
      call(RECOMMEND_TOOL, { customerName: 'Fictional Holdings PLC', asked: 'what should I lead with' }),
      'n3',
    );
    expect(out.result.outcome).toBe('not_found');
    expect(out.result.spoken).toContain("couldn't find that account");
  });

  it('still recommends on a real account of theirs', async () => {
    const out = await service().executeToolCall(
      dana,
      call(RECOMMEND_TOOL, { customerName: 'Williams Collective', asked: 'what should I lead with' }),
      'n4',
    );
    expect(out.result.ok).toBe(true);
    expect(out.result.refused).toBe(false);
  });

  it('sends a fact tool that was handed no question somewhere rather than into a dead end', async () => {
    const out = await service().executeToolCall(dana, call('GetRevenueSummary', { customerName: 'my customer' }), 'n5');
    expect(out.result.outcome).toBe('not_found');
    expect(out.result.spoken).toContain('generally');
    expect(out.result.spoken).not.toContain("couldn't find that account");
  });

  it('answers a fact tool that was handed the question from the trade instead', async () => {
    const out = await service().executeToolCall(
      dana,
      call('GetCustomerReturns', {
        customerName: 'a potential customer',
        asked: 'how do returns usually run for a customer like that',
      }),
      'n6',
    );
    expect(out.result.ok).toBe(true);
    expect(out.result.outcome).toBe('answered');
  });

  it('leaves a real account on the fact tools untouched', async () => {
    const out = await service().executeToolCall(dana, call('GetRevenueSummary', { customerName: 'Williams Collective' }), 'n7');
    expect(out.result.ok).toBe(true);
    expect(out.result.refused).toBe(false);
  });
});
