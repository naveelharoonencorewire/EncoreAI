import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// out loud the period is read from the rep's words, and words that name none keep the period in the model's copy of the question

const scope = scopeFromToken('dana');
const ASKED = 'Show me monthly sales for Williams Collective over the last 12 months.';
const MONTHS = /^## Williams Collective, month by month, \w+ \d{4} to \w+ \d{4}/;

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    new ConversationStateStore(),
  );
}

async function call(svc: RealtimeService, args: RealtimeToolCallRequest['arguments'], name = 'GetPeriodSales') {
  return (await svc.executeToolCall(scope, { sessionId: 's1', callId: randomUUID(), name, arguments: args }, randomUUID())).result;
}

const monthly = (svc: RealtimeService, said: string) =>
  call(svc, { customerName: 'Williams Collective', category: 'Monthly', asked: said, heard: said }, 'GetWhispersByCategory');

describe('a spoken period sales call whose heard words name no period', () => {
  it('answers the twelve months the model copied when the rep only said "Show me."', async () => {
    const svc = voice();
    const first = await call(svc, { customerName: 'Williams Collective', asked: ASKED, heard: ASKED });
    expect(first.written).toMatch(MONTHS);
    const again = await call(svc, { customerName: 'Williams Collective', asked: ASKED, heard: 'Show me.' });
    expect(again.written).toMatch(MONTHS);
  });

  it('answers the twelve months when the heard words only name the account', async () => {
    const r = await call(voice(), {
      customerName: 'Williams Collective',
      asked: ASKED,
      heard: "None of those. I want Williams Collective. They're a contractor",
    });
    expect(r.written).toMatch(MONTHS);
  });

  it("keeps the rep's own period over the model's copy", async () => {
    const r = await call(voice(), { customerName: 'Williams Collective', asked: ASKED, heard: 'Show me last month.' });
    expect(r.written).not.toMatch(MONTHS);
    expect(r.written).toMatch(/last month/i);
  });

  it('keeps last month when neither the rep nor the model named a period', async () => {
    const r = await call(voice(), {
      customerName: 'Williams Collective',
      asked: 'Show me sales for Williams Collective.',
      heard: 'Show me.',
    });
    expect(r.written).not.toMatch(MONTHS);
    expect(r.written).toMatch(/last month/i);
  });
});

describe('a spoken monthly follow-up whose words and copy both name no period', () => {
  it('keeps the twelve months just answered when the copy is only the account named again', async () => {
    const svc = voice();
    expect((await monthly(svc, ASKED)).written).toMatch(MONTHS);
    const again = await monthly(svc, "None of those. I want Williams Collective. They're a contractor.");
    expect(again.written).toMatch(MONTHS);
    expect((await monthly(svc, 'Show me.')).written).toMatch(MONTHS);
  });

  it('answers last month when no period was asked before', async () => {
    const r = await monthly(voice(), 'Show me.');
    expect(r.written).not.toMatch(MONTHS);
  });

  it('takes a period the rep names over the one held', async () => {
    const svc = voice();
    await monthly(svc, ASKED);
    const r = await monthly(svc, 'Show me last month.');
    expect(r.written).not.toMatch(MONTHS);
  });

  it('holds the period only straight after a period answer', async () => {
    const svc = voice();
    await monthly(svc, ASKED);
    await call(svc, { customerName: 'Williams Collective', asked: 'What do they buy?', heard: 'What do they buy?' }, 'GetCustomerItems');
    const r = await monthly(svc, 'Show me.');
    expect(r.written).not.toMatch(MONTHS);
  });
});
