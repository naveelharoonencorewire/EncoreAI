import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, RESEARCH_TOOL } from '@nudge/shared';
import type { RealtimeToolCallRequest } from '@nudge/shared';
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

// one of their accounts said a letter or two out is put to their book before anything is searched, out loud as typed

const scope = scopeFromToken('dana');

class Searched extends NoResearchProvider {
  readonly asked: string[] = [];
  override async look(req: ResearchRequest): Promise<ResearchResult> {
    this.asked.push(req.subject);
    return super.look(req);
  }
}

// the classifier behind AskNudge reads a bare misspelt name as needing an account, and its work reading then calls it a general question
class BareName extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const named = /colective/i.test(req.text) ? 'wiliams colective' : null;
    return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: named } };
  }
  async workReading(): Promise<'work'> {
    return 'work';
  }
}

function voice(llm: FakeLlmProvider = new FakeLlmProvider(), research = new Searched()): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    research,
  );
}

type Args = RealtimeToolCallRequest['arguments'];

function call(svc: RealtimeService, name: string, args: Args): Promise<ToolCallOutcome> {
  return svc.executeToolCall(scope, { callId: randomUUID(), sessionId: randomUUID(), name, arguments: args }, randomUUID());
}

describe('a spoken lookup naming one of their accounts misspelt', () => {
  it('offers the account back and searches nothing', async () => {
    const research = new Searched();
    const heard = 'any news on singelton company';
    const r = await call(voice(undefined, research), RESEARCH_TOOL, { subject: 'singelton company', asked: heard, heard });
    expect(r.result.outcome).toBe('clarify');
    expect(r.result.spoken).toMatch(/^Did you mean Singleton Company/);
    expect(research.asked).toEqual([]);
  });

  it("searches as asked when only the model's copy of the question came", async () => {
    const research = new Searched();
    const r = await call(voice(undefined, research), RESEARCH_TOOL, {
      subject: 'singelton company',
      asked: 'any news on singelton company',
    });
    expect(r.result.spoken).not.toMatch(/^Did you mean/);
  });
});

describe('a misspelt account said on its own to AskNudge', () => {
  it('is offered back as "did you mean", never answered from the trade', async () => {
    const heard = 'wiliams colective';
    const r = await call(voice(new BareName()), ASK_TOOL, { asked: heard, heard });
    expect(r.result.outcome).toBe('clarify');
    expect(r.result.spoken).toMatch(/^Did you mean Williams Collective/);
  });

  it("is answered from the trade when only the model's copy came", async () => {
    const r = await call(voice(new BareName()), ASK_TOOL, { asked: 'wiliams colective' });
    expect(r.result.outcome).toBe('answered');
  });
});
