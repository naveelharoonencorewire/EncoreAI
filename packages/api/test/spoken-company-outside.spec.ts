import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { INDUSTRY_TOOL, RECOMMEND_TOOL, RESEARCH_TOOL, webLookupQuestion } from '@nudge/shared';
import type { IndustryDraft, RealtimeToolCallRequest } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';
import { tradeSearchOver } from './support/trade-search';

// a company outside the book asked about out loud is profiled and planned for, and is who "them" means next, as typed

const scope = scopeFromToken('dana');
const WILLIAMS = 'Williams Collective';
const ASKED = webLookupQuestion('ENS electrical');
const OUTSIDE = /^ENS electrical isn't one of your accounts, so this is from their published pages\./i;

class Searched extends NoResearchProvider {
  readonly asked: string[] = [];
  override async look(req: ResearchRequest): Promise<ResearchResult> {
    this.asked.push(req.subject);
    return super.look(req);
  }
}

// the trade answer for a loosely said company writes the company's own name, as the live model does
class NamesWeatherTech extends FakeLlmProvider {
  override async industry(question: string): Promise<IndustryDraft> {
    if (!/weather etch/i.test(question)) return super.industry(question);
    const said =
      'Listings for Weathertech mention molding work. You probably mean WeatherTech, whose Bolingbrook campus has molding lines, and WeatherTech runs a large warehouse.';
    return { spoken: said, written: said };
  }
}

function voice(llm: FakeLlmProvider = new FakeLlmProvider(), research = new Searched()): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm, tradeSearchOver(llm)),
    new ValidationService(),
    research,
  );
}

type Args = RealtimeToolCallRequest['arguments'];

function call(svc: RealtimeService, name: string, args: Args, sessionId: string = randomUUID()): Promise<ToolCallOutcome> {
  return svc.executeToolCall(scope, { callId: randomUUID(), sessionId, name, arguments: args }, randomUUID());
}

describe('a spoken lookup of a company outside the book, asked in general', () => {
  it('is profiled and planned for, not searched as a lookup', async () => {
    const research = new Searched();
    const svc = voice(undefined, research);
    const session = randomUUID();
    const heard = 'tell me about ENS electrical';
    const first = await call(svc, RESEARCH_TOOL, { subject: 'ENS electrical', asked: heard, heard }, session);
    expect(first.result.written).toContain(ASKED);
    expect(research.asked).toEqual([]);
    const r = await call(svc, RESEARCH_TOOL, { subject: 'ENS electrical', asked: 'yes', heard: 'yes' }, session);
    expect(r.result.written).toMatch(OUTSIDE);
    expect(r.result.written).toContain('Then a brief call plan');
    expect(research.asked).toEqual([]);
  });

  it('is searched when the words ask one thing about it', async () => {
    const research = new Searched();
    const heard = 'any news on ENS electrical';
    await call(voice(undefined, research), RESEARCH_TOOL, { subject: 'ENS electrical', asked: heard, heard });
    expect(research.asked).toEqual(['ENS electrical']);
  });

  it("is asked about before the web when only the model's copy of the question came, and profiled on a yes", async () => {
    const research = new Searched();
    const svc = voice(undefined, research);
    const session = randomUUID();
    const first = await call(svc, RESEARCH_TOOL, { subject: 'ENS electrical', asked: 'tell me about ENS electrical' }, session);
    expect(first.result.written).toContain(ASKED);
    expect(research.asked).toEqual([]);
    const r = await call(svc, RESEARCH_TOOL, { subject: 'ENS electrical', asked: 'yes', heard: 'yes' }, session);
    expect(r.result.written).toMatch(OUTSIDE);
  });
});

describe('a spoken trade question naming a company outside the book', () => {
  it('is profiled and planned for', async () => {
    const svc = voice();
    const session = randomUUID();
    const heard = 'okay im out here huntin ENS electrical whatchu got for me';
    const first = await call(svc, INDUSTRY_TOOL, { asked: heard, heard }, session);
    expect(first.result.written).toContain(ASKED);
    const r = await call(svc, INDUSTRY_TOOL, { asked: 'yes', heard: 'yes' }, session);
    expect(r.result.written).toMatch(OUTSIDE);
  });

  it("is the trade answer alone when only the model's copy came", async () => {
    const r = await call(voice(), INDUSTRY_TOOL, { asked: 'okay im out here huntin ENS electrical whatchu got for me' });
    expect(r.result.written).not.toMatch(/isn't one of your accounts/);
  });
});

describe('"them" after a spoken trade answer about a company said too loosely to search for', () => {
  async function afterTheTrade(svc: RealtimeService, session: string, heard = true): Promise<void> {
    const asked = `tell me about ${WILLIAMS}`;
    await call(svc, 'GetCustomerBriefing', { customerName: WILLIAMS, asked, heard: asked }, session);
    const trade = 'What can you tell me about the weather etch building in bolingbrook Illinois?';
    const r = await call(
      svc,
      INDUSTRY_TOOL,
      { subject: 'Weather Etch building', asked: trade, ...(heard ? { heard: trade } : {}) },
      session,
    );
    expect(r.intent).toBe('industry_knowledge');
  }

  it('means that company, not the account left in play', async () => {
    const svc = voice(new NamesWeatherTech());
    const session = randomUUID();
    await afterTheTrade(svc, session);
    const heard = 'What electrical products could I sell them?';
    const r = await call(svc, RECOMMEND_TOOL, { asked: heard, heard }, session);
    expect(r.customerName).toBeNull();
    expect(r.result.written).toMatch(/^WeatherTech isn't one of your accounts, so this is from their published pages\./);
    expect(r.result.written).not.toContain(WILLIAMS);
  });

  it("keeps the account in play when only the model's copy of the trade question came", async () => {
    const svc = voice(new NamesWeatherTech());
    const session = randomUUID();
    await afterTheTrade(svc, session, false);
    const heard = 'What electrical products could I sell them?';
    const r = await call(svc, RECOMMEND_TOOL, { asked: heard, heard }, session);
    expect(r.customerName).toBe(WILLIAMS);
  });
});
