import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksHowYouAre, asksToStop, namesTheBook, workReadingFrom } from '@nudge/shared';
import type { Classification, IntentName, WorkReading } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { StandaloneInput } from '../src/llm/llm.provider';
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

// a coach talking a new rep through a garbage truck prospect must not be asked "which customer" or declined on sales method

const dana = scopeFromToken('dana');

// the classifier's readings as the live model gives them, and a reading of each question fixed by the test
class AsLive extends FakeLlmProvider {
  constructor(
    private readonly routes: Record<string, IntentName>,
    private readonly readings: Record<string, WorkReading>,
  ) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const intent = this.routes[req.text];
    if (!intent) return c;
    return {
      ...c,
      intent,
      requiresClarification: intent === 'clarification_required',
      portfolioView: intent === 'portfolio' ? 'opportunity' : c.portfolioView,
      entities: { ...c.entities, customerName: null },
    };
  }

  async workReading({ question }: StandaloneInput): Promise<WorkReading | null> {
    return this.readings[question] ?? null;
  }
}

class Watching extends SalesToolRouter {
  readonly portfolio: unknown[] = [];
  override async runPortfolio(req: Parameters<SalesToolRouter['runPortfolio']>[0]): ReturnType<SalesToolRouter['runPortfolio']> {
    this.portfolio.push(req);
    return super.runPortfolio(req);
  }
  override async run(req: ToolRequest): ReturnType<SalesToolRouter['run']> {
    return super.run(req);
  }
}

function pipeline(llm: FakeLlmProvider): { p: PipelineService; tools: Watching } {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const tools = new Watching(data, cache);
  return {
    tools,
    p: new PipelineService(
      new ClassificationService(llm),
      new EntityResolutionService(data, cache),
      tools,
      new AnswerGenerationService(llm),
      new ValidationService(),
      new ConversationStateStore(),
    ),
  };
}

describe('the reading itself', () => {
  it('takes only the three answers', () => {
    expect(workReadingFrom('{"reading":"work"}')).toBe('work');
    expect(workReadingFrom('{"reading":"maybe"}')).toBeNull();
    expect(workReadingFrom('not json')).toBeNull();
  });

  it('knows a question about their own book when it sees one', () => {
    expect(namesTheBook('who are my largest accounts')).toBe(true);
    expect(namesTheBook('Can you tell me which manufacturers I should be looking at?')).toBe(false);
  });

  it('hears the greeting and the sign-off the coach used', () => {
    expect(asksHowYouAre("Hey, how the heck are you today? It's good to talk to a robotic slave.")).toBe(true);
    expect(asksToStop("Very cool. I'll let you know how the call turns out later.")).toBe(true);
    expect(asksToStop("I'll let you know their order count")).toBe(false);
  });
});

describe("a question about the rep's work that needs none of their figures", () => {
  const prospect = 'I have finally lined up a call with a company that builds garbage trucks. What should I be talking to him about?';
  const book = 'What do you think Frank might recommend that I do on this first call?';
  const bake = 'how do I bake a cake';
  const makers = 'Can you tell me which manufacturers I should be looking at?';
  const owed = 'how much do they owe us';
  const llm = new AsLive(
    {
      [prospect]: 'customer_briefing',
      [book]: 'unsupported_request',
      [bake]: 'unsupported_request',
      [makers]: 'portfolio',
      [owed]: 'customer_briefing',
    },
    { [prospect]: 'work', [book]: 'work', [bake]: 'off', [makers]: 'work', [owed]: 'account' },
  );

  it('is answered from general knowledge rather than asked which customer', async () => {
    const r = await pipeline(llm).p.run(randomUUID(), dana, prospect, 'w1');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('customer_briefing');
    expect(r.clarificationQuestion).toBeNull();
  });

  it('still asks which customer when the reading says it needs one of theirs', async () => {
    const r = await pipeline(llm).p.run(randomUUID(), dana, owed, 'w2');
    expect(r.outcome).toBe('clarify');
  });

  it('is answered rather than declined, and off topic is still declined', async () => {
    expect((await pipeline(llm).p.run(randomUUID(), dana, book, 'w3')).outcome).toBe('answered');
    expect((await pipeline(llm).p.run(randomUUID(), dana, bake, 'w4')).outcome).toBe('unsupported');
  });

  it('is not answered with their accounts ranked when nothing names the book', async () => {
    const { p, tools } = pipeline(llm);
    const r = await p.run(randomUUID(), dana, makers, 'w5');
    expect(r.outcome).toBe('answered');
    expect(tools.portfolio).toHaveLength(0);
  });
});

// an agreement or an override is between the distributor and one account, so the trade has no answer however the reading comes back
describe('a question about what is on or off an agreement, with no account named', () => {
  const offSpa = "What's not on a SPA that should be?";
  const overridden = "What's being overridden?";
  const llm = new AsLive({ [offSpa]: 'price_method', [overridden]: 'price_method' }, { [offSpa]: 'work', [overridden]: 'work' });

  it('asks which customer rather than answering from the trade', async () => {
    for (const [q, id] of [
      [offSpa, 's1'],
      [overridden, 's2'],
    ] as const) {
      const r = await pipeline(llm).p.run(randomUUID(), dana, q, id);
      expect(r.outcome).toBe('clarify');
      expect(r.clarificationQuestion).toMatch(/which customer/i);
    }
  });
});
