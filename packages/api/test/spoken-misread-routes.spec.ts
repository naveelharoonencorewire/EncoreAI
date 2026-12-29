import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, asksForDates, MONTHLY_FEED_TITLE, RESEARCH_TOOL } from '@nudge/shared';
import type { Classification, RealtimeToolCallRequest } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the spoken model can pick the same wrong tool the typed router does, and the words the rep said put it right as they do typed

const scope = scopeFromToken('dana');

function voice(llm: FakeLlmProvider = new FakeLlmProvider()): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
  );
}

type Args = RealtimeToolCallRequest['arguments'];

function call(svc: RealtimeService, name: string, args: Args, sessionId = randomUUID()): Promise<ToolCallOutcome> {
  return svc.executeToolCall(scope, { callId: randomUUID(), sessionId, name, arguments: args }, randomUUID());
}

describe('a spoken lookup of one of their accounts', () => {
  it('gives their briefing when the rep asked to be briefed', async () => {
    const heard = 'brief me on Williams Collective';
    const r = await call(voice(), RESEARCH_TOOL, { subject: 'Williams Collective', asked: heard, heard });
    expect(r.intent).toBe('customer_briefing');
    expect(r.served).toBe('GetCustomerBriefing');
  });

  it('answers a sales figure from their figures', async () => {
    const heard = 'what were the sales for Williams Collective last year';
    const r = await call(voice(), RESEARCH_TOOL, { subject: 'Williams Collective', asked: heard, heard });
    expect(r.intent).toBe('revenue_facts');
    expect(r.served).toBe('GetRevenueSummary');
  });

  it('stays the lookup when the rep asked for what is published', async () => {
    const heard = 'brief me on the latest news about Williams Collective';
    const r = await call(voice(), RESEARCH_TOOL, { subject: 'Williams Collective', asked: heard, heard });
    expect(r.intent).toBe('research');
  });

  it("stays the lookup when only the model's copy of the question came, since nothing heard overrules its pick", async () => {
    const r = await call(voice(), RESEARCH_TOOL, { subject: 'Williams Collective', asked: 'brief me on Williams Collective' });
    expect(r.intent).toBe('research');
  });
});

describe('spoken asks the tool read the wrong way', () => {
  it('gives what to push when asked what they should be buying more of', async () => {
    const heard = 'what should Williams Collective be buying more of';
    const r = await call(voice(), 'GetCustomerProductGroups', { customerName: 'Williams Collective', asked: heard, heard });
    expect(r.intent).toBe('recommendation');
  });

  it('keeps the groups they buy nothing in when the words ask for those', async () => {
    const heard = 'what product groups does Williams Collective not buy';
    const r = await call(voice(), 'GetCustomerProductGroups', { customerName: 'Williams Collective', asked: heard, heard });
    expect(r.intent).toBe('product_groups');
  });

  it('gives the month figures and the Monthly feed for monthly concerns', async () => {
    const heard = 'what are my top 3 monthly concerns for Williams Collective';
    const r = await call(voice(), 'GetCustomerBriefing', { customerName: 'Williams Collective', asked: heard, heard });
    expect(r.intent).toBe('monthly');
    expect(r.served).toBe('GetPeriodSales');
    expect(r.result.written).toContain(MONTHLY_FEED_TITLE);
  });

  it('gives the revenue figure when the revenue whispers were picked for "what is the revenue"', async () => {
    const heard = 'what is the revenue for Williams Collective';
    const r = await call(voice(), 'GetWhispersByCategory', {
      customerName: 'Williams Collective',
      category: 'Revenue',
      asked: heard,
      heard,
    });
    expect(r.intent).toBe('revenue_facts');
    expect(r.served).toBe('GetRevenueSummary');
  });

  it('keeps the revenue whispers when the words ask about the opportunity', async () => {
    const heard = 'what revenue could I win from Williams Collective';
    const r = await call(voice(), 'GetWhispersByCategory', {
      customerName: 'Williams Collective',
      category: 'Revenue',
      asked: heard,
      heard,
    });
    expect(r.intent).toBe('revenue');
  });
});

// the typed router asks back which period, as the catch-all spoken tool hands the question to it
class AsksBackOnTheDates extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (!asksForDates(req.text)) return c;
    return {
      ...c,
      intent: 'clarification_required',
      recommendedTool: null,
      requiresClarification: true,
      clarificationQuestion: 'Which period do you mean for those sales?',
      entities: { ...c.entities, customerName: null },
    };
  }
}

describe('what period the figures just said cover, asked out loud', () => {
  it('reads them again with their dates when the router asks back which period', async () => {
    const svc = voice(new AsksBackOnTheDates());
    const session = randomUUID();
    const first = 'what is the revenue for Williams Collective';
    await call(svc, 'GetRevenueSummary', { customerName: 'Williams Collective', asked: first, heard: first }, session);
    const heard = 'what period do those sales cover';
    const r = await call(svc, ASK_TOOL, { asked: heard, heard }, session);
    expect(r.result.outcome).toBe('answered');
    expect(r.intent).toBe('revenue_facts');
    expect(r.customerName).toBe('Williams Collective');
    expect(r.result.written).toContain('Dates covered:');
  });
});
