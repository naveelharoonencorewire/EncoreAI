import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, RESEARCH_TOOL, webLookupQuestion } from '@nudge/shared';
import type { PermissionScope, RealtimeToolCallRequest } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';
import { tradeSearchOver } from './support/trade-search';

// a company or another account named out loud in place of the one in play is answered from the words the rep said, as typed is

const dana = scopeFromToken('dana');
const WILLIAMS = 'Williams Collective';
const EMCOR: CustomerRecord = { custId: 9101, name: 'EMCOR', customerType: 'CONTRACTOR', aliases: [] };

// one account renamed to share a word with the one in play, and EMCOR held in the book with no figures
class Names extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const listed = (await super.listCustomers(ids)).map((c) =>
      c.custId === 184 ? { ...c, name: 'WILLIAMS POWER CONTR', aliases: [] } : c,
    );
    return ids.includes(EMCOR.custId) ? [...listed, EMCOR] : listed;
  }
}

const scope: PermissionScope = { ...dana, unansweredCustIds: [...(dana.unansweredCustIds ?? []), EMCOR.custId] };

function voice(): RealtimeService {
  const data = new Names();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider(), tradeSearchOver(new FakeLlmProvider())),
    new ValidationService(),
  );
}

type Args = RealtimeToolCallRequest['arguments'];

function call(svc: RealtimeService, name: string, args: Args, sessionId: string): Promise<ToolCallOutcome> {
  return svc.executeToolCall(scope, { callId: randomUUID(), sessionId, name, arguments: args }, randomUUID());
}

async function withWilliams(svc: RealtimeService, session: string): Promise<void> {
  const heard = "what were Williams Collective's sales last year";
  const first = await call(svc, 'GetRevenueSummary', { customerName: WILLIAMS, asked: heard, heard }, session);
  expect(first.customerName).toBe(WILLIAMS);
}

describe('a company named out loud in place of the account in play', () => {
  it('is answered as outside the book when the spoken model leaves the account in play', async () => {
    const svc = voice();
    const session = randomUUID();
    await withWilliams(svc, session);
    const heard = 'okay im out here huntin ENS electrical whatchu got for me';
    const first = await call(svc, 'GetRevenueSummary', { asked: heard, heard }, session);
    expect(first.result.written).toContain(webLookupQuestion('ENS electrical'));
    const r = await call(svc, ASK_TOOL, { asked: 'yes', heard: 'yes' }, session);
    expect(r.customerName).toBeNull();
    expect(r.result.written).toMatch(/^ENS electrical isn't one of your accounts, so this is from their published pages\./);
  });

  it('keeps the account in play for words that name no company', async () => {
    const svc = voice();
    const session = randomUUID();
    await withWilliams(svc, session);
    const heard = 'what about their lighting';
    const r = await call(svc, 'GetRevenueSummary', { asked: heard, heard }, session);
    expect(r.customerName).toBe(WILLIAMS);
  });

  it("keeps the account in play when only the model's copy of the question came", async () => {
    const svc = voice();
    const session = randomUUID();
    await withWilliams(svc, session);
    const r = await call(svc, 'GetRevenueSummary', { asked: 'okay im out here huntin ENS electrical whatchu got for me' }, session);
    expect(r.customerName).toBe(WILLIAMS);
  });

  it('reads "EMCOR / CTSI" with EMCOR in play as a company of its own', async () => {
    const svc = voice();
    const session = randomUUID();
    const asked = 'Tell me about EMCOR';
    const first = await call(svc, RESEARCH_TOOL, { subject: 'EMCOR', asked, heard: asked }, session);
    expect(first.result.written).toContain('EMCOR');
    const heard = 'Tell me about EMCOR / CTSI';
    const second = await call(svc, 'GetCustomerBriefing', { asked: heard, heard }, session);
    expect(second.result.written).toContain(webLookupQuestion('EMCOR / CTSI'));
    const r = await call(svc, ASK_TOOL, { asked: 'yes', heard: 'yes' }, session);
    expect(r.customerName).toBeNull();
    expect(r.result.written).toMatch(/^EMCOR \/ CTSI isn't one of your accounts, so this is from their published pages\./);
  });

  it('answers another account named whole that shares a word with the one in play', async () => {
    const svc = voice();
    const session = randomUUID();
    await withWilliams(svc, session);
    const heard = 'Provide sales data for WILLIAMS POWER CONTR for last month';
    const r = await call(svc, 'GetRevenueSummary', { asked: heard, heard }, session);
    expect(r.customerName).toBe('WILLIAMS POWER CONTR');
  });
});

describe('a company outside the book named out loud with nothing in play', () => {
  it('is said to be outside the book, then profiled and planned for', async () => {
    const heard = 'okay im out here huntin ENS electrical whatchu got for me';
    const svc = voice();
    const session = randomUUID();
    const first = await call(svc, 'GetCustomerBriefing', { asked: heard, heard }, session);
    expect(first.result.written).toContain(webLookupQuestion('ENS electrical'));
    const r = await call(svc, ASK_TOOL, { asked: 'yes', heard: 'yes' }, session);
    expect(r.result.outcome).toBe('answered');
    expect(r.result.written).toMatch(/^ENS electrical isn't one of your accounts, so this is from their published pages\./);
    expect(r.result.written).toContain('Then a brief call plan');
  });

  it("asks which account when only the model's copy of the question came", async () => {
    const r = await call(
      voice(),
      'GetCustomerBriefing',
      { asked: 'okay im out here huntin ENS electrical whatchu got for me' },
      randomUUID(),
    );
    expect(r.result.written).not.toMatch(/isn't one of your accounts/);
  });
});
