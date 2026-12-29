import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksForPublished, RESEARCH_TOOL, webLookupQuestion } from '@nudge/shared';
import type { Classification, ResearchFinding } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// a competitor said in passing is no ask for the published record, where asking who an account competes with is

class StubProvider implements ResearchProvider {
  readonly seen: ResearchRequest[] = [];
  async look(req: ResearchRequest): Promise<ResearchResult> {
    this.seen.push(req);
    return { findings: [finding()], message: null };
  }
  async explain(): Promise<null> {
    return null;
  }
}

function finding(): ResearchFinding {
  return {
    claim: 'Their trade press lists two regional rivals in public works supply.',
    tier: 'trade_press',
    sourceName: 'Trade press',
    url: 'https://example.com/rivals',
    publishedAt: null,
    fetchedAt: new Date().toISOString(),
  };
}

// the live model can file any of these as research or the trade, where the fake reads them otherwise, so the reading is set by hand
class ReadsAs extends FakeLlmProvider {
  constructor(private readonly shape: Partial<Classification>) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      ...this.shape,
    } as Classification;
  }
}

const researched = (subject: string): ReadsAs =>
  new ReadsAs({
    intent: 'research',
    recommendedTool: null,
    researchSubject: subject,
    researchNeeds: 'background',
    entities: { customerName: subject } as Classification['entities'],
  });

const dana = scopeFromToken('dana');

async function typed(llm: FakeLlmProvider, asked: string) {
  const stub = new StubProvider();
  const r = await pipeline({ llm, research: stub, findings: new NoopResearchFindingsWriter() }).run(randomUUID(), dana, asked, 'c1');
  return { r, searched: stub.seen.length };
}

describe('reading a competitor said in passing', () => {
  it('reads who an account competes with, or news of its competitors, as the published record', () => {
    for (const said of [
      "Who are Williams Collective's competitors?",
      "So who's Williams Collective's biggest competitors right now?",
      'who are their main competitors in this market',
      'what competitors do they have',
      'who do they compete with',
      'who are the main competitors for Williams Collective',
      'Who are Williams Collective\u2019s competitors?',
      "any news on Williams Collective's competitors",
    ]) {
      expect(asksForPublished(said), said).toBe(true);
    }
  });

  it('does not read a passing competitor as the published record', () => {
    for (const said of [
      'which of my accounts buy from a competitor',
      'how do I win Williams Collective back from their competitor',
      'what do competitors charge for LED retrofits',
      'What has Williams Collective bought from us since a competitor opened down the road?',
      'Brief me on Williams Collective, a competitor has been calling on them',
      'tell me about Williams Collective, a competitor has been calling on them',
      'how do we compete against the big box stores on price',
      'how do our sales to Williams Collective stack up against the competition',
    ]) {
      expect(asksForPublished(said), said).toBe(false);
    }
  });
});

describe('a competitor said in passing, at each place the words are read after the route', () => {
  it('reads the figures asked of one of their accounts, not the web, when the model sent it to research', async () => {
    const plain = await typed(researched('Williams Collective'), 'What has Williams Collective bought from us since last spring?');
    const { r, searched } = await typed(
      researched('Williams Collective'),
      'What has Williams Collective bought from us since a competitor opened down the road?',
    );
    expect(searched).toBe(0);
    expect(r.intent).not.toBe('research');
    expect(r.intent).toBe(plain.r.intent);
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('gives the briefing asked for, not the web, when the model sent it to research', async () => {
    const { r, searched } = await typed(
      researched('Williams Collective'),
      'Brief me on Williams Collective, a competitor has been calling on them',
    );
    expect(searched).toBe(0);
    expect(r.tool).toBe('GetCustomerBriefing');
  });

  it('still asks which source for one of their accounts asked about in general', async () => {
    const { r, searched } = await typed(
      researched('Williams Collective'),
      'tell me about Williams Collective, a competitor has been calling on them',
    );
    expect(searched).toBe(0);
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(['Their figures', 'What is published']);
  });

  it('still asks before the web for a name outside the book', async () => {
    const { r, searched } = await typed(
      researched('Fictional Holdings PLC'),
      'tell me about Fictional Holdings PLC, a competitor has been calling on them',
    );
    expect(searched).toBe(0);
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(webLookupQuestion('Fictional Holdings PLC'));
  });

  it('still asks which source for one of their accounts named in lower case in a trade question', async () => {
    const llm = new ReadsAs({
      intent: 'industry_knowledge',
      recommendedTool: null,
      researchSubject: null,
      entities: { customerName: null } as Classification['entities'],
    });
    const { r, searched } = await typed(llm, 'williams collective says a competitor is cheaper on LED retrofits, how do I answer that');
    expect(searched).toBe(0);
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(['Their figures', 'What is published']);
  });

  it('answers a trade question about what competitors charge from the trade, with no web search', async () => {
    const llm = new ReadsAs({
      intent: 'industry_knowledge',
      recommendedTool: null,
      researchSubject: null,
      entities: { customerName: null } as Classification['entities'],
    });
    const { r, searched } = await typed(llm, 'what do competitors charge for LED retrofits');
    expect(searched).toBe(0);
    expect(r.outcome).toBe('answered');
  });

  it('leaves the figures to the spoken model when the spoken tool sent the lookup', async () => {
    const stub = new StubProvider();
    const data = new MockDataProvider();
    const cache = new CacheService();
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
      stub,
    );
    const asked = 'what are the sales for Williams Collective since a competitor opened nearby';
    svc.noteUtterance(dana, 'v1', 'user', asked);
    const out = await svc.executeToolCall(
      dana,
      { sessionId: 'v1', callId: 'c1', name: RESEARCH_TOOL, arguments: { subject: 'Williams Collective', asked } },
      randomUUID(),
    );
    expect(stub.seen).toHaveLength(0);
    expect(out.result.outcome).toBe('answered');
  });

  it('still looks up who one of their accounts competes with, typed, with no question back', async () => {
    const { r, searched } = await typed(researched('Williams Collective'), "Who are Williams Collective's competitors?");
    expect(searched).toBe(1);
    expect(r.outcome).not.toBe('clarify');
  });
});
