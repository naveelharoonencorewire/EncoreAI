import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksAboutTheMonth, asksForOthers, asksForRanked, rankedCount } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import type { ToolRequest } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';

// the most important thing to do this week, with the account named when asked which, is answered as asked and not as a general briefing

const dana = scopeFromToken('dana');

describe('the words that decide the kind of answer', () => {
  it('reads the one most important thing as their ranking, cut to one', () => {
    expect(asksForRanked('What is the most important thing I do this week')).toBe(true);
    expect(rankedCount('What is the most important thing I do this week')).toBe(1);
    expect(rankedCount('what are the top three things to raise')).toBe(3);
    expect(asksForRanked('what should I focus on with them')).toBe(true);
  });

  it('reads their usual month, and leaves a year alone', () => {
    expect(asksAboutTheMonth('Can you tell me what product groups fell below their usual month?')).toBe(true);
    expect(asksAboutTheMonth('what fell this month')).toBe(true);
    expect(asksAboutTheMonth('what product groups fell last year')).toBe(false);
  });

  it('reads "what other product groups" as more of the same, and a full question as its own', () => {
    expect(asksForOthers('What other product groups?')).toBe(true);
    expect(asksForOthers('any others?')).toBe(true);
    expect(asksForOthers('what other products should I sell them in lighting')).toBe(false);
    expect(asksForOthers('what product groups fell')).toBe(false);
  });
});

// the question needs a customer, and the bare name in reply is read as one
class AsLive extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (/most important thing/i.test(req.text)) {
      return {
        ...c,
        intent: 'customer_briefing',
        requiresClarification: true,
        clarificationQuestion: 'Which customer would you like?',
        entities: { ...c.entities, customerName: null },
      };
    }
    if (/^williams collective$/i.test(req.text.trim())) {
      return {
        ...c,
        intent: 'customer_briefing',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    }
    return c;
  }
}

class Watching extends SalesToolRouter {
  readonly asked: ToolRequest[] = [];
  override async run(req: ToolRequest): ReturnType<SalesToolRouter['run']> {
    this.asked.push(req);
    return super.run(req);
  }
}

describe('a question resumed after "which customer"', () => {
  it('is answered as the question asked, their top opening, and not as the name given in reply', async () => {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const llm = new AsLive();
    const tools = new Watching(data, cache);
    const p = new PipelineService(
      new ClassificationService(llm),
      new EntityResolutionService(data, cache),
      tools,
      new AnswerGenerationService(llm),
      new ValidationService(),
      new ConversationStateStore(),
    );
    const session = randomUUID();
    const first = await p.run(session, dana, 'What is the most important thing I do this week', 'c1');
    expect(first.outcome).toBe('clarify');
    await p.run(session, dana, 'Williams Collective', 'c2');
    const briefing = tools.asked.find((r) => r.tool === 'GetCustomerBriefing');
    expect(briefing?.ranked).toBe(true);
    expect(briefing?.topN).toBe(1);
  });
});
