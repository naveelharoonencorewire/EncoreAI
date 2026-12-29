import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { RESEARCH_TOOL } from '@nudge/shared';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline, router } from './support/pipeline';
import { tradeSearchOver } from './support/trade-search';

// a name that matches nothing in the book is asked about before the web is searched, since a rep's own account typed loosely reads just like a stranger

const ASKED = "I can't find ENS electrical in your accounts. Shall I look them up on the web?";
const OUTSIDE = /^ENS electrical isn't one of your accounts, so this is from their published pages\./i;

// the live model hands back the account in play for a company it does not know, and names nobody once no account is in play
class InPlayEcho extends FakeLlmProvider {
  readonly traded: string[] = [];
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (/Williams Collective/.test(req.text))
      return { ...c, intent: 'revenue_facts', entities: { ...c.entities, customerName: 'Williams Collective' } };
    const inPlay = req.state?.activeCustomer?.name ?? null;
    if (inPlay) return { ...c, intent: 'revenue_facts', requiresClarification: false, entities: { ...c.entities, customerName: inPlay } };
    return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: null } };
  }
  override async industry(question: string): ReturnType<FakeLlmProvider['industry']> {
    this.traded.push(question);
    return super.industry(question);
  }
}

async function asked(): Promise<{ p: PipelineService; llm: InPlayEcho; s: ReturnType<typeof scopeFromToken> }> {
  const llm = new InPlayEcho();
  const p = buildPipeline({ llm });
  const s = scopeFromToken('dana');
  await p.run('ens', s, "What were Williams Collective's sales last year?", 'c1');
  const r = await p.run('ens', s, 'okay big dog im out here huntin ENS electrical whatchu got for me', 'c2');
  expect(r.outcome).toBe('clarify');
  expect(r.answer).toBeNull();
  expect(r.clarificationQuestion).toBe(ASKED);
  expect(r.clarificationOptions).toEqual(['Search the web']);
  expect(llm.traded).toEqual([]);
  return { p, llm, s };
}

describe('a typed company outside the book', () => {
  it('is asked about before anything is looked up', async () => {
    await asked();
  });

  it('is profiled and planned for once the rep says yes', async () => {
    const { p, s } = await asked();
    const r = await p.run('ens', s, 'yes', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.spoken ?? '').toMatch(OUTSIDE);
    expect(r.answer?.written ?? '').not.toContain('Williams Collective');
  });

  it('is looked up when the button is pressed', async () => {
    const { p, s } = await asked();
    const r = await p.run('ens', s, 'Search the web', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.spoken ?? '').toMatch(OUTSIDE);
  });

  it('is never looked up on a no, and which account is asked', async () => {
    const { p, llm, s } = await asked();
    const r = await p.run('ens', s, 'no', 'c3');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Which account did you mean?');
    expect(llm.traded).toEqual([]);
  });

  it('is looked up with no question when the words already ask for the published record', async () => {
    const llm = new InPlayEcho();
    const p = buildPipeline({ llm });
    const s = scopeFromToken('dana');
    await p.run('ens', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('ens', s, 'okay what is the latest news on ENS electrical online', 'c2');
    expect(r.clarificationQuestion ?? '').not.toBe(ASKED);
  });
});

class Searched extends NoResearchProvider {
  readonly asked: string[] = [];
  override async look(req: ResearchRequest): Promise<ResearchResult> {
    this.asked.push(req.subject);
    return super.look(req);
  }
}

function voice(research: Searched): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider(), tradeSearchOver(new FakeLlmProvider())),
    new ValidationService(),
    research,
  );
}

function call(svc: RealtimeService, name: string, args: RealtimeToolCallRequest['arguments'], sessionId: string): Promise<ToolCallOutcome> {
  return svc.executeToolCall(scopeFromToken('dana'), { callId: randomUUID(), sessionId, name, arguments: args }, randomUUID());
}

describe('a spoken company outside the book', () => {
  it('is asked about first, and profiled once the rep says yes', async () => {
    const research = new Searched();
    const svc = voice(research);
    const session = randomUUID();
    const heard = 'tell me about ENS electrical';
    const first = await call(svc, RESEARCH_TOOL, { subject: 'ENS electrical', asked: heard, heard }, session);
    expect(first.result.written).toContain(ASKED);
    expect(first.result.written).not.toMatch(/isn't one of your accounts/);
    expect(research.asked).toEqual([]);
    const then = await call(svc, RESEARCH_TOOL, { subject: 'ENS electrical', asked: 'yes', heard: 'yes' }, session);
    expect(then.result.written).toMatch(OUTSIDE);
  });

  it('is searched with no question when the words ask for news of it', async () => {
    const research = new Searched();
    const heard = 'any news on ENS electrical';
    await call(voice(research), RESEARCH_TOOL, { subject: 'ENS electrical', asked: heard, heard }, randomUUID());
    expect(research.asked).toEqual(['ENS electrical']);
  });
});
