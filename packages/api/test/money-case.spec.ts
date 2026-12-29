import { describe, it, expect, afterEach } from 'vitest';
import { PAYBACK_TOOL, SAVING_SOURCE_OPTIONS, SAVING_SOURCE_QUESTION, savingQuoteFrom } from '@nudge/shared';
import type { CustomerRef, JobFacts, MemoryReading, SourceLink } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import type { ResearchProvider, TradeSearchRequest, TradeSearchResult } from '../src/research/research.provider';
import { moneyCaseAnswer } from '../src/answer/money-case-answer';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { CacheService } from '../src/cache/cache.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const cost = { kind: 'project cost' as const, amount: 60000, said: '$60,000' };
const spend = { kind: 'annual energy spend' as const, amount: 25000, said: '$25,000' };
const job = (over: Partial<JobFacts> = {}): JobFacts => ({ turn: 1, projectType: 'retrofit', installs: ['led lighting'], ...over });
const WILLIAMS: CustomerRef = { custId: 1, name: 'Williams Collective' } as CustomerRef;

function figures(text: string): string[] {
  return text.match(/\$?\d[\d,]*(?:\.\d+)?%?/g) ?? [];
}

// the job is held from earlier turns, and this turn's words add nothing to it
class Holding extends FakeLlmProvider {
  async memoryNote(): Promise<MemoryReading> {
    return { note: 'They are planning a retrofit.', job: null };
  }
  async savingQuote({ searched, sources }: { job: string; searched: string; sources: readonly SourceLink[] }) {
    return savingQuoteFrom(
      JSON.stringify({ ranges: [{ said: 'cut lighting energy use by 50% to 70%', url: sources[0].url }] }),
      searched,
      sources,
    );
  }
}

class Searching implements ResearchProvider {
  asked: string[] = [];
  async look(): Promise<never> {
    throw new Error('not looked up here');
  }
  async explain(req: TradeSearchRequest): Promise<TradeSearchResult> {
    this.asked.push(req.question);
    return {
      text: 'LED retrofits in warehouses typically cut lighting energy use by 50% to 70%.',
      sources: [{ name: 'energy.gov', url: 'https://www.energy.gov/led-lighting' }],
    };
  }
}

// the account is put in play by a question of its own, then the job is held under it as the note would hold it
async function withJob(held: JobFacts | null, research?: ResearchProvider) {
  const state = new ConversationStateStore();
  const p = pipeline({ answerLlm: new Holding(), state, research });
  const scope = scopeFromToken('dana');
  const first = await p.run('pay', scope, 'How are Williams Collective doing?', 'c1');
  if (held) {
    const s = state.getOrCreate('pay', scope);
    s.jobFacts = { [String(first.resolvedCustId)]: held };
    state.save(s);
  }
  return { p, scope, state };
}

describe('a payback asked about a job the rep has described', () => {
  it('gets the money case alone, worked out in code from their figures, with no brief', async () => {
    const { p, scope } = await withJob(job({ figures: [cost, spend], saving: { percent: 30, said: '30%' } }));
    const r = await p.run('pay', scope, "What's the payback on that?", 'c2');
    expect(r.intent).toBe('money_case');
    expect(r.answer?.brief).toBeUndefined();
    expect(r.answer?.written).toContain('Simple payback: 8 years, worked out as $60,000 divided by $7,500, before any incentive');
    expect(r.answer?.spoken).toBe('On your figures it pays back in 8 years, before any incentive. The working is on screen.');
    const claims = (r.answer?.factualClaims ?? []).join(' | ');
    for (const f of figures(r.answer?.written.replace(/^## .*$/m, '') ?? '')) expect(claims).toContain(f);
  });

  it('names the figures still to find out and works nothing out from a gap', async () => {
    const { p, scope } = await withJob(job({ figures: [cost] }));
    const r = await p.run('pay', scope, "What's the payback on that?", 'c2');
    expect(r.intent).toBe('money_case');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toMatch(/Simple payback/);
    expect(r.answer?.written).toContain(
      "There's no payback yet. It still needs what the site spends on energy a year and the saving to expect.",
    );
    expect(r.answer?.written).toContain('- What the site spends on energy a year, from a recent utility bill');
    expect(r.answer?.written).not.toContain('The budget for the project');
    expect(r.answer?.spoken).toContain("I can't work out the payback for Williams Collective yet.");
  });

  it('asks where the saving comes from when it is the one figure missing, and the answer resumes the payback', async () => {
    const research = new Searching();
    const { p, scope, state } = await withJob(job({ figures: [cost, spend] }), research);
    const asked = await p.run('pay', scope, "What's the payback on that?", 'c2');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe(SAVING_SOURCE_QUESTION);
    expect(state.getOrCreate('pay', scope).pendingClarification?.resume).toBe('money_case');
    const r = await p.run('pay', scope, SAVING_SOURCE_OPTIONS[1], 'c3');
    expect(r.intent).toBe('money_case');
    expect(r.answer?.brief).toBeUndefined();
    expect(research.asked).toHaveLength(1);
    expect(r.answer?.written).toMatch(/Expected saving: 50% to 70% of the energy spend \(a published estimate from the page below, read /);
    expect(r.answer?.written).toContain('https://www.energy.gov/led-lighting');
    expect(r.answer?.spoken).toContain('On your figures and a published saving of 50% to 70%, it pays back in');
  });

  it('does not ask about the saving when the budget is missing too', async () => {
    const { p, scope } = await withJob(job({ figures: [spend] }));
    const r = await p.run('pay', scope, "What's the payback on that?", 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('the budget for the project and the saving to expect');
  });

  it('shows an incentive an earlier brief found beside the payback, never in it', () => {
    const held = job({
      figures: [cost, spend],
      saving: { percent: 30, said: '30%' },
      size: { amount: 200, unit: 'fixtures', said: '200 fixtures' },
    });
    const answer = moneyCaseAnswer({
      customer: WILLIAMS,
      job: held,
      incentives: {
        programs: [{ name: 'ComEd Lighting', kind: 'utility', amount: { dollars: 50, per: 'fixture' } }] as never,
        sources: [{ name: 'comed.com', url: 'https://www.comed.com/lighting' }],
        read: '2026-11-17',
        zip: '60540',
        forJob: 'x',
      },
    });
    expect(answer.written).toContain('Simple payback: 8 years');
    expect(answer.written).toContain('If ComEd Lighting is approved at $10,000');
    expect(answer.written).toContain('https://www.comed.com/lighting');
  });
});

describe('a payback asked with no job described', () => {
  function service(): RealtimeService {
    const data = new MockDataProvider();
    const cache = new CacheService();
    return new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new Holding()),
      new ValidationService(),
    );
  }

  it('is answered from the trade even when the voice model reached for the payback tool', async () => {
    const r = await service().executeToolCall(
      scopeFromToken('dana'),
      {
        sessionId: 'v1',
        callId: 'c1',
        name: PAYBACK_TOOL,
        arguments: { customerName: 'Williams Collective', asked: "what's the typical payback on a lighting control system" },
      },
      'x-c1',
    );
    expect(r.intent).toBe('industry_knowledge');
  });

  it('declares the spoken tool with the account required and the words open', () => {
    const tool = buildRealtimeToolSchemas().find((t) => t.name === PAYBACK_TOOL);
    expect(tool?.parameters.required).toEqual(['customerName']);
    expect(Object.keys(tool?.parameters.properties ?? {})).toEqual(['customerName', 'asked']);
  });
});

describe('the classifier told a job is held', () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });

  async function userMessage(held: JobFacts | null): Promise<string> {
    const sent: { messages: { role: string; content: string }[] }[] = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as (typeof sent)[number]);
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"intent":"money_case"}' } }] }) } as unknown as Response;
    }) as unknown as typeof fetch;
    const state = new ConversationStateStore().getOrCreate('ctx', scopeFromToken('dana'));
    state.activeCustomer = WILLIAMS;
    if (held) state.jobFacts = { '1': held };
    await new OpenAiLlmProvider({ apiKey: 'k', fastModel: 'm', smartModel: 'm' }).classify({ text: "what's the payback on that?", state });
    const messages = sent[0]?.messages ?? [];
    return messages[messages.length - 1]?.content ?? '';
  }

  it('reads the job from state, in the words the brief shows it', async () => {
    const user = await userMessage(job({ figures: [cost] }));
    expect(user).toContain('The rep has described a job at Williams Collective: a retrofit, LED lighting, a project cost of $60,000.');
  });

  it('is told nothing of a job when none is held', async () => {
    expect(await userMessage(null)).not.toContain('described a job');
  });
});
