import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksTheirCompetitors, asksWhyTheyStopped, RESEARCH_TOOL } from '@nudge/shared';
import type { Classification, ResearchFinding } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// who an account competes with is a question about their market, and only buying from a competitor is a question about what they stopped buying

const KEPT = [
  'Are they buying them from a competitor now?',
  'have they gone to a competitor',
  'did they go to a competitor',
  'I think they went to a competitor',
  'a competitor took that business',
  'are they buying from competitors instead',
  'which competitor are they buying from',
  'which competitor did williams collective switch to',
  'Which competitor did Williams Collective switch to for its missing purchases?',
  'they switched to a competitor last year',
];

const RELEASED = [
  "Who are Williams Collective's competitors?",
  "So who's Williams Collective's biggest competitors right now?",
  'what competitors do they have',
  'who do they compete with',
  'who are their main competitors in this market',
];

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

const dana = scopeFromToken('dana');

// the live classifier reads a competitor question about a named company as research, where the fake reads a briefing
class ReadAsResearch extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'research',
      researchSubject: 'Williams Collective',
      researchNeeds: 'background',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
    } as Classification;
  }
}

describe('the competitor wordings', () => {
  it('keeps reading buying from a competitor as a question about what they stopped buying', () => {
    for (const q of KEPT) expect(asksWhyTheyStopped(q), q).toBe(true);
    for (const q of KEPT) expect(asksTheirCompetitors(q), q).toBe(false);
  });

  it('reads who an account competes with as a question about their market', () => {
    for (const q of RELEASED) expect(asksWhyTheyStopped(q), q).toBe(false);
    for (const q of RELEASED) expect(asksTheirCompetitors(q), q).toBe(true);
  });

  it('still reads why they stopped, with a competitor named or not', () => {
    expect(asksWhyTheyStopped('Why did Williams Collective stop buying those items? Is it a competitor?')).toBe(true);
    expect(asksWhyTheyStopped('are they buying it elsewhere')).toBe(true);
  });
});

describe("asked who an account's competitors are", () => {
  it('looks them up as published on the company, typed, with no lapsed items and no question back', async () => {
    const stub = new StubProvider();
    const p = pipeline({ llm: new ReadAsResearch(), research: stub, findings: new NoopResearchFindingsWriter() });
    const r = await p.run(randomUUID(), dana, "Who are Williams Collective's competitors?", 'c1');
    expect(r.intent).toBe('research');
    expect(r.tool).not.toBe('GetCustomerItems');
    expect(r.outcome).not.toBe('clarify');
    expect(stub.seen).toHaveLength(1);
    expect(stub.seen[0].subject).toBe('Williams Collective');
    expect(r.answer?.written).toContain('Trade press');
    expect(r.answer?.framing?.basis.join(' ')).toContain('published');
  });

  it('is not turned into what they stopped buying when the classifier read it as research', async () => {
    const stub = new StubProvider();
    const p = pipeline({ llm: new ReadAsResearch(), research: stub, findings: new NoopResearchFindingsWriter() });
    const r = await p.run(randomUUID(), dana, "So who's Williams Collective's biggest competitors right now?", 'c1');
    expect(r.intent).toBe('research');
    expect(r.tool).not.toBe('GetCustomerItems');
    expect(stub.seen).toHaveLength(1);
    expect(r.answer?.written).not.toContain('Their data shows that they stopped');
  });

  it('looks them up out loud too, when the spoken tool sent the lookup', async () => {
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
    const asked = "So who's Williams Collective's biggest competitors right now?";
    svc.noteUtterance(dana, 'v1', 'user', asked);
    const out = await svc.executeToolCall(
      dana,
      { sessionId: 'v1', callId: 'c1', name: RESEARCH_TOOL, arguments: { subject: 'Williams Collective', asked } },
      randomUUID(),
    );
    expect(out.result.outcome).not.toBe('clarify');
    expect(stub.seen).toHaveLength(1);
    expect(stub.seen[0].subject).toBe('Williams Collective');
    expect(out.result.written).not.toContain('Their data shows that they stopped');
  });

  it('leaves a white-space question that rules out competitor purchases where the classifier sent it', async () => {
    const stub = new StubProvider();
    const p = pipeline({ research: stub, findings: new NoopResearchFindingsWriter() });
    const asked =
      'For Williams Collective, what product categories are credible white-space opportunities based on what the account already buys? Rank the top three and explain the evidence for each without inventing competitor purchases.';
    const r = await p.run(randomUUID(), dana, asked, 'c1');
    expect(r.intent).toBe('product_groups');
    expect(stub.seen).toHaveLength(0);
  });

  it('still answers buying from a competitor with what they stopped buying', async () => {
    const r = await pipeline({ llm: new ReadAsResearch() }).run(
      randomUUID(),
      dana,
      'Is Williams Collective buying from a competitor now?',
      'c1',
    );
    expect(r.answer?.written).toContain('Their data shows that they stopped');
  });

  it('is told to the spoken model as a lookup, kept apart from buying from a competitor', () => {
    const said = buildRealtimeInstructions('en');
    expect(said).toMatch(/who an account's own competitors are/i);
    expect(said).toContain(RESEARCH_TOOL);
  });
});
