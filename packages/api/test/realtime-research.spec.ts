import { describe, it, expect } from 'vitest';
import { buildRealtimeInstructions, buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { NARROW_TO_SITE, RESEARCH_OFF, RESEARCH_TOOL, webLookupQuestion } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

class StubProvider implements ResearchProvider {
  readonly seen: ResearchRequest[] = [];
  constructor(private readonly findings: ResearchFinding[]) {}
  async look(req: ResearchRequest): Promise<ResearchResult> {
    this.seen.push(req);
    return { findings: this.findings, message: null };
  }
  async explain(): Promise<null> {
    return null;
  }
}

function service(research?: ResearchProvider): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    research ?? new NoResearchProvider(),
  );
}

const dana = scopeFromToken('dana');

function call(name: string, args: Record<string, unknown>) {
  return { sessionId: 's1', callId: 'c1', name, arguments: args };
}

// one plain finding, since these tests are about what is asked and offered, and what a source said is beside the point
function finding(claim: string): ResearchFinding {
  return {
    claim,
    tier: 'trade_press',
    sourceName: 'Trade press',
    url: 'https://example.com/who',
    publishedAt: null,
    // taken now, since the realtime path reads the wall clock and a pinned date makes the test expire on its tier freshness window
    fetchedAt: new Date().toISOString(),
  };
}

// a company that matches nothing in the book is asked about first, and the rep's yes comes back in the same session
async function askedThenYes(svc: RealtimeService, args: Record<string, unknown>, callId: string) {
  const heard = 'who runs Ford';
  const asked = await svc.executeToolCall(dana, call(RESEARCH_TOOL, { ...args, asked: heard, heard }), `${callId}-ask`);
  expect(asked.result.written).toContain(webLookupQuestion('Ford'));
  return svc.executeToolCall(dana, call(RESEARCH_TOOL, { ...args, asked: 'yes', heard: 'yes' }), callId);
}

describe('the voice path can reach research, the same as typing can', () => {
  it('offers the tool to the model alongside the fact tools', () => {
    const schemas = buildRealtimeToolSchemas();
    const research = schemas.find((s) => s.name === RESEARCH_TOOL);
    expect(research).toBeDefined();
    // the model decides whether the question is specific without asking the rep which source to use
    expect(research?.parameters.required).toEqual(['subject', 'specificQuestion']);
    // every other tool answers about one account, so this one must not demand a customer
    expect(research?.parameters.properties.customerName).toBeUndefined();
  });

  it('tells the model when to call it, and that its answer is not their own data', () => {
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toContain(RESEARCH_TOOL);
    expect(instructions).toContain('published sources');
  });

  it('forbids asking the rep what kind of research they want', () => {
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toContain('NEVER ask the rep what kind of research');
    expect(instructions).toContain('to be more specific');
  });

  it('defaults to background when the model leaves the kind out', async () => {
    const stub = new StubProvider([]);
    await service(stub).executeToolCall(dana, call(RESEARCH_TOOL, { subject: 'iAutomation' }), 'x6');
    expect(stub.seen).toHaveLength(1);
    expect(stub.seen[0].needs).toBe('background');
  });

  it('says nothing is switched on rather than refusing, with no fetcher behind it', async () => {
    const out = await askedThenYes(service(), { subject: 'Ford', needs: 'background' }, 'x1');
    expect(out.result.spoken).toBe(RESEARCH_OFF);
    expect(out.result.spoken).not.toContain('I can only help with your accounts');
    expect(out.result.figures).toEqual([]);
  });

  it('never resolves an account, since a subject to look up need not be one', async () => {
    const stub = new StubProvider([]);
    const out = await service(stub).executeToolCall(
      dana,
      call(RESEARCH_TOOL, { subject: 'Rockwell Automation', needs: 'technical' }),
      'x2',
    );
    expect(out.custId).toBeNull();
    expect(stub.seen[0].subject).toBe('Rockwell Automation');
  });

  // asking which site before looking anything up reads as broken, however careful it means to be
  it('answers for the company and offers to narrow, rather than asking first', async () => {
    const stub = new StubProvider([finding('Ford is run by Jim Farley.')]);
    const out = await askedThenYes(service(stub), { subject: 'Ford', needs: 'people' }, 'x3');
    expect(out.result.outcome).toBe('answered');
    expect(out.result.spoken).toContain(NARROW_TO_SITE);
    expect(stub.seen).toHaveLength(1);
    expect(stub.seen[0].site).toBeNull();
  });

  it('says nothing about narrowing once the rep has named the site', async () => {
    const stub = new StubProvider([finding('Ford is run by Jim Farley.')]);
    const svc = service(stub);
    const heard = 'who runs Ford in Dearborn';
    const asked = await svc.executeToolCall(
      dana,
      call(RESEARCH_TOOL, { subject: 'Ford', needs: 'people', site: 'Dearborn', asked: heard, heard }),
      'x4-ask',
    );
    expect(asked.result.outcome).toBe('clarify');
    // the yes carries no site, so the one named comes back from the question held
    const out = await svc.executeToolCall(dana, call(RESEARCH_TOOL, { subject: 'Ford', asked: 'yes', heard: 'yes' }), 'x4');
    expect(out.result.spoken).not.toContain(NARROW_TO_SITE);
    expect(stub.seen[0].site).toBe('Dearborn');
  });

  it('hands the claims over as the figures, so a source that was read can be quoted and nothing else', async () => {
    const finding: ResearchFinding = {
      claim: 'They opened a plant in Dearborn in June',
      tier: 'trade_press',
      sourceName: 'Trade press',
      url: 'https://example.com/story',
      publishedAt: '2026-06-02T00:00:00.000Z',
      fetchedAt: new Date().toISOString(),
    };
    const out = await askedThenYes(service(new StubProvider([finding])), { subject: 'Ford', needs: 'background', site: 'Dearborn' }, 'x4');
    expect(out.result.outcome).toBe('answered');
    expect(out.result.figures.join(' ')).toContain('Dearborn');
    // a rep driving cannot use a URL, so it is written and never spoken
    expect(out.result.spoken).not.toContain('https://');
    expect(out.result.written).toContain('https://example.com/story');
  });

  it('still refuses a name that is neither a fact tool nor research', async () => {
    const out = await service().executeToolCall(dana, call('DoSomethingElse', { customerName: 'Williams Collective' }), 'x5');
    expect(out.result.ok).toBe(false);
    expect(out.result.outcome).toBe('unsupported');
  });
});

// a source choice must not be read out as "I can't answer that as-is, because CHARTER STEEL DIVISION is one of your accounts"
describe('a question that comes back from a tool is asked, not apologised for', () => {
  it('tells the model a clarify result is a question rather than a refusal', () => {
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toContain('is a QUESTION for the rep, not a refusal');
    expect(instructions).toContain('Never open by saying you cannot answer');
  });
});
