import { describe, it, expect } from 'vitest';
import {
  BRIEF_TITLES,
  BRIEF_QUESTIONS_NOTE,
  isVisitBrief,
  lookingUpWith,
  playbookFor,
  PLAYBOOKS,
  PUTTING_A_BRIEF_TOGETHER,
  sectionCharts,
  stillToFindOut,
  VISIT_BRIEF_TOOL,
} from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { CacheService } from '../src/cache/cache.service';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import type {
  CallPrepDraft,
  GroupPerformance,
  GroupPerformanceList,
  JobFacts,
  MemoryNoteInput,
  MemoryReading,
  MetricFact,
  ProductGroup,
  ProductGroupList,
} from '@nudge/shared';
import { briefFrame } from '../src/answer/visit-brief-answer';
import { caseLines, moneyCase, paybackSaid } from '../src/answer/money-case';
import type { BriefReads } from '../src/answer/visit-brief-answer';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { CallPrepInput } from '../src/llm/llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';
import { withAccount } from '../src/pipeline/pipeline-result';
import { publicAnswer } from '../src/conversation/source-tables';

const ASK = "I'm seeing Williams Collective tomorrow";

// every figure a brief shows has to stand in a line code wrote from a tool, so none comes from a model
function figures(text: string): string[] {
  return text.match(/\$?\d[\d,]*(?:\.\d+)?%?/g) ?? [];
}

class Asking extends FakeLlmProvider {
  constructor(private readonly questions: string[]) {
    super();
  }
  override async callPrep(): Promise<CallPrepDraft> {
    return { questions: this.questions, actions: [] };
  }
}

describe('a visit brief', () => {
  it('is one page in the order of the chain, routed by its own intent', async () => {
    const r = await pipeline().run('brief', scopeFromToken('dana'), ASK, 'c1');
    expect(r.intent).toBe('visit_brief');
    expect(r.outcome).toBe('answered');
    const brief = r.answer?.brief;
    expect(isVisitBrief(brief)).toBe(true);
    expect(brief?.sections.map((s) => s.id)).toEqual(['account', 'changed', 'money', 'lead', 'ask']);
    const kinds = (id: string) => sectionCharts(brief?.sections.find((s) => s.id === id) ?? {}).map((c) => c.kind);
    expect(kinds('account')).toEqual(['sparkline', 'strip']);
    expect(kinds('changed')).toEqual(['waterfall']);
    for (const s of brief?.sections ?? []) expect(r.answer?.written).toContain(`### ${s.title}`);
    expect(r.answer?.written).toContain(BRIEF_QUESTIONS_NOTE);
  });

  it("opens What changed with the briefing's top whispers, word for word and at most three", async () => {
    const r = await pipeline().run('brief', scopeFromToken('dana'), ASK, 'c1');
    const changed = r.answer?.brief?.sections.find((s) => s.id === 'changed')?.lines ?? [];
    const custId = r.answer?.brief?.custId ?? 0;
    const data = new MockDataProvider();
    const texts = [...(await data.getWhispers(custId, ['Briefing'])), ...(await data.getRankedWhispers(custId, 10))].map((w) =>
      w.text.trim(),
    );
    const fromWhispers = changed.filter((l) => texts.includes(l));
    expect(fromWhispers.length).toBeGreaterThan(0);
    expect(fromWhispers.length).toBeLessThanOrEqual(3);
    expect(changed.slice(0, fromWhispers.length)).toEqual(fromWhispers);
    // the sales statement says what the account section's first line says, so it is left out
    expect(changed.join(' ')).not.toContain('Annual sales are');
  });

  it('lists the data it was built from under its sources button, as the briefing does', async () => {
    const scope = scopeFromToken('dana');
    const r = await pipeline().run('brief', scope, ASK, 'c1');
    const tables = (r.answer?.tableSnapshots ?? []).map((s) => s.table);
    expect(tables).toContain('MainSlsHist');
    expect(tables).toContain('NudgeRevenueProductCategoryTable + ChannelRev201');
    // two reads can share a table, so each is named for the part of the page it backs
    const titles = (r.answer?.tableSnapshots ?? []).map((s) => s.title);
    expect(new Set(titles).size).toBe(titles.length);
    const briefing = await pipeline().run('briefing', scope, 'What should I talk to Williams Collective about?', 'c2');
    expect(briefing.intent).toBe('customer_briefing');
    expect(briefing.answer?.tableSnapshots?.length).toBeGreaterThan(0);
    for (const t of (briefing.answer?.tableSnapshots ?? []).map((s) => s.table)) expect(tables).toContain(t);
    expect(publicAnswer(r.answer ?? null, scope)?.tableSources?.length).toBe(r.answer?.tableSnapshots?.length);
  });

  it('shows no figure a tool did not serve, on screen or out loud', async () => {
    const r = await pipeline({ answerLlm: new Asking(['What changed in their lighting work?']) }).run(
      'brief',
      scopeFromToken('dana'),
      ASK,
      'c1',
    );
    const claims = (r.answer?.factualClaims ?? []).join(' | ');
    for (const f of [...figures(r.answer?.written ?? ''), ...figures(r.answer?.spoken ?? '')]) expect(claims).toContain(f);
  });

  it('drops a question that brings a figure of its own', async () => {
    const llm = new Asking(['Would they commit to $250,000 next year?', 'What happened to their lighting work?']);
    const r = await pipeline({ answerLlm: llm }).run('brief', scopeFromToken('dana'), ASK, 'c1');
    expect(r.answer?.written).not.toContain('250,000');
    expect(r.answer?.brief?.sections.find((s) => s.id === 'ask')?.lines).toEqual(['What happened to their lighting work?']);
  });

  it('never calls the realistic figure a share of the gap, since it can be the larger', async () => {
    const r = await pipeline().run('brief', scopeFromToken('dana'), ASK, 'c1');
    const money = r.answer?.brief?.sections.find((s) => s.id === 'money')?.lines ?? [];
    expect(money[0]).toMatch(/^Open opportunity/);
    expect(money.join(' ')).not.toMatch(/realistic/i);
  });

  it('is still served when one of its reads fails, marked partial and without that part', async () => {
    class NoLapsed extends MockDataProvider {
      override async getLapsedItems(): Promise<never> {
        throw new Error('timed out');
      }
    }
    const r = await pipeline({ data: new NoLapsed() }).run('brief', scopeFromToken('dana'), ASK, 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.brief?.partial).toBe(true);
    expect(r.answer?.written).not.toContain('Stopped buying');
    expect(r.answer?.written).toContain(BRIEF_TITLES.account);
  });

  it("reads the job with this turn's words in, and asks only for what is still missing", async () => {
    class Reading extends FakeLlmProvider {
      async memoryNote(input: MemoryNoteInput): Promise<MemoryReading> {
        const words = input.turns.map((t) => t.rep).join(' ');
        return {
          note: 'They are preparing a visit.',
          job: /retrofit/.test(words)
            ? { projectType: 'retrofit', vertical: 'data center', figures: [{ kind: 'project cost', said: '$60,000' }] }
            : null,
        };
      }
    }
    const llm = new Reading();
    const r = await pipeline({ answerLlm: llm }).run(
      'brief',
      scopeFromToken('dana'),
      "I'm seeing Williams Collective tomorrow about a $60,000 retrofit at their data center",
      'c1',
    );
    const brief = r.answer?.brief;
    expect(brief?.job).toBe('a retrofit in a data center, a project cost of $60,000');
    expect(brief?.playbook?.label).toBe('data center');
    expect(brief?.toFindOut.some((l) => /What the job is/.test(l))).toBe(false);
    expect(brief?.toFindOut.some((l) => /budget/.test(l))).toBe(false);
    expect(brief?.toFindOut.some((l) => /ZIP/.test(l))).toBe(true);
  });

  it('keeps the job it read for the next turn', async () => {
    const state = new ConversationStateStore();
    class Reading extends FakeLlmProvider {
      async memoryNote(): Promise<MemoryReading> {
        return { note: 'They are preparing a visit.', job: { projectType: 'expansion' } };
      }
    }
    const r = await pipeline({ answerLlm: new Reading(), state }).run('brief', scopeFromToken('dana'), ASK, 'c1');
    const held = state.getOrCreate('brief', scopeFromToken('dana')).jobFacts ?? {};
    expect(held[String(r.resolvedCustId)]).toMatchObject({ projectType: 'expansion' });
  });

  it('gives the question writer the largest problem first and no figure it then repeats', async () => {
    const seen: CallPrepInput[] = [];
    class Watching extends FakeLlmProvider {
      override async callPrep(input: CallPrepInput): Promise<CallPrepDraft> {
        seen.push(input);
        return super.callPrep(input);
      }
    }
    await pipeline({ answerLlm: new Watching() }).run('brief', scopeFromToken('dana'), ASK, 'c1');
    expect(seen).toHaveLength(1);
    expect(seen[0].facts[0]).toMatch(/^Biggest issue: /);
  });
});

describe('the visit brief button', () => {
  it('briefs the account it was pressed under, with no model reading the words', async () => {
    let classified = 0;
    class Counting extends FakeLlmProvider {
      override async classify(...a: Parameters<FakeLlmProvider['classify']>): ReturnType<FakeLlmProvider['classify']> {
        classified++;
        return super.classify(...a);
      }
    }
    const llm = new Counting();
    const p = pipeline({ llm, answerLlm: llm });
    const other = await p.run('btn', scopeFromToken('dana'), 'How are sales at Hollis Partners?', 'c1');
    expect(other.resolvedCustomerName).not.toBe('Williams Collective');
    classified = 0;
    const r = await p.run(
      'btn',
      scopeFromToken('dana'),
      'Give me a visit brief for Williams Collective',
      'c2',
      undefined,
      undefined,
      [],
      'UTC',
      {
        ask: { intent: 'visit_brief' },
        account: 'Williams Collective',
      },
    );
    expect(classified).toBe(0);
    expect(r.intent).toBe('visit_brief');
    expect(r.answer?.brief?.account).toBe('Williams Collective');
  });

  it('is offered on an answer about one account and never on the brief itself', async () => {
    const one = withAccount(await pipeline().run('acct', scopeFromToken('dana'), 'How are sales at Williams Collective?', 'c1'));
    expect(one.answer?.account).toEqual({ custId: one.resolvedCustId, name: 'Williams Collective' });
    const brief = withAccount(await pipeline().run('acct2', scopeFromToken('dana'), ASK, 'c1'));
    expect(brief.answer?.account).toBeUndefined();
    const book = withAccount(await pipeline().run('acct3', scopeFromToken('dana'), 'Which of my accounts are growing fastest?', 'c1'));
    expect(book.answer?.account).toBeUndefined();
  });
});

describe('a visit brief asked for out loud', () => {
  function service(): RealtimeService {
    const data = new MockDataProvider();
    const cache = new CacheService();
    return new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
    );
  }

  it('runs the typed brief, says the short version and hands every figure it holds to voice', async () => {
    const out = await service().executeToolCall(
      scopeFromToken('dana'),
      { sessionId: 'v1', callId: 'c1', name: VISIT_BRIEF_TOOL, arguments: { customerName: 'Williams Collective', asked: ASK } },
      'x1',
    );
    expect(out.intent).toBe('visit_brief');
    expect(out.result.ok).toBe(true);
    expect(out.result.spoken).toMatch(/^Here's your brief for Williams Collective\./);
    expect(isVisitBrief(out.answer?.brief)).toBe(true);
    // the page travels to the browser beside the spoken version, which ends by saying it's on screen
    expect(out.result.brief).toEqual(out.answer?.brief);
    expect(out.result.spoken).toMatch(/The full brief is on screen\.$/);
    const figures = out.result.figures.join(' | ');
    for (const f of out.result.spoken.match(/\$?\d[\d,]*(?:\.\d+)?%?/g) ?? []) expect(figures).toContain(f);
  });

  it('declares the tool with the account required and the words open', () => {
    const schema = buildRealtimeToolSchemas().find((s) => s.name === VISIT_BRIEF_TOOL);
    expect(schema?.parameters.required).toEqual(['customerName']);
    expect(schema?.parameters.properties.asked).toBeDefined();
    expect(lookingUpWith(VISIT_BRIEF_TOOL)).toBe(PUTTING_A_BRIEF_TOGETHER);
  });
});

describe('what a brief leads with', () => {
  const customer = { custId: 7, name: 'Acme Plant', customerType: 'Industrial' };
  const fact = (key: string, display: string, value: number): MetricFact => ({ key, label: key, value, display });
  const gap = (name: string, buyers: number, of: number, model?: string): ProductGroup => ({
    name,
    buying: false,
    target: null,
    sales: null,
    peers: { buyers, of, customerType: 'industrial' },
    model: model ? fact('group_model_sales', model, 1) : null,
  });
  const moved = (name: string, change: number): GroupPerformance => ({
    name,
    sales: 1000,
    changeValue: change,
    facts: [
      fact('group_change', `${change < 0 ? '-' : '+'}$${Math.abs(change).toLocaleString('en-US')}`, change),
      fact('group_change_pct', '20%', 20),
    ],
  });
  const groups = (list: ProductGroup[]): ProductGroupList => ({
    customer,
    source: 's',
    filter: 'gap',
    groups: list,
    buyingCount: 4,
    potentialCount: 9,
    asOf: '2026-11-01',
    partial: false,
  });
  const performance = (list: GroupPerformance[]): GroupPerformanceList => ({
    customer,
    view: 'drift',
    groups: list,
    groupCount: list.length,
    totals: [],
    asOf: '2026-11-01',
    partial: false,
  });
  const reads = (over: Partial<BriefReads>): BriefReads => ({
    customer,
    card: null,
    quarters: null,
    grew: null,
    fell: null,
    gaps: null,
    opportunity: null,
    lapsed: null,
    job: null,
    ...over,
  });
  const lead = (r: BriefReads): string[] => briefFrame(r).sections.find((s) => s.id === 'lead')?.lines ?? [];

  it('picks a listed line most of their type buy, in the order of reason, angle and caveat', () => {
    const lines = lead(
      reads({
        gaps: groups([gap('Wire', 10, 65), gap('Lighting', 40, 65, '$12,400')]),
        fell: performance([moved('Controls', -9000)]),
        job: { priorities: ['uptime', 'energy'], turn: 1 },
      }),
    );
    expect(lines).toEqual([
      'Lead with Lighting: they buy none of it',
      'Why: most industrial accounts buy it, 40 of the 65 across the business, worth $12,400 over two years at the industrial share',
      `Angle: ${PLAYBOOKS.industrial.angle} You've said uptime and energy matter to them, so lead on those.`,
      "Caveat: their data can't show whether they buy Lighting from someone else, so ask who supplies it now",
    ]);
  });

  it('wins back the largest fall when no listed line is bought by most of their type, and says the data cannot show why', () => {
    const r = reads({ gaps: groups([gap('Wire', 10, 65)]), fell: performance([moved('Controls', -9000)]) });
    const lines = lead(r);
    expect(lines[0]).toBe('Lead with Controls, to win back what fell away');
    expect(lines[1]).toBe('Why: it fell by $9,000 on last year (20%), more than any other product group');
    expect(lines.at(-1)).toMatch(/^Caveat: their data can't show why it fell/);
    expect(briefFrame(r).leadSpoken).toBe("I'd lead with winning back Controls.");
  });

  it('says a minority line is a minority, and only leads with growth when nothing else is there', () => {
    expect(lead(reads({ gaps: groups([gap('Wire', 10, 65)]) })).at(-1)).toMatch(
      /^Caveat: fewer than half of the industrial accounts buy it/,
    );
    expect(lead(reads({ grew: performance([moved('Wire', 5000)]) }))[0]).toBe("Lead with Wire, where they're already buying more");
  });

  it('leads with the install the rep named and the maker proposed, and the pick from the figures follows', () => {
    const r = reads({
      fell: performance([moved('Services', -9000)]),
      job: { installs: ['lighting controls', 'led lighting'], proposing: 'Lutron', turn: 1 },
    });
    expect(lead(r)).toEqual([
      "Lead with the lighting controls and LED lighting job you've described, putting Lutron forward",
      `Angle: ${PLAYBOOKS.industrial.angle}`,
      'From their figures, raise Services next, to win back what fell away',
      'Why: it fell by $9,000 on last year (20%), more than any other product group',
      expect.stringMatching(/^Caveat: their data can't show why it fell/),
    ]);
    expect(briefFrame(r).leadSpoken).toBe(
      "I'd lead with the lighting controls and LED lighting job you've described, putting Lutron forward, then winning back Services.",
    );
  });

  it('leads with the named install alone when the figures pick nothing, and names no maker the rep has not', () => {
    const r = reads({ job: { installs: ['hvac'], turn: 1 } });
    expect(lead(r)).toEqual(["Lead with the HVAC job you've described", `Angle: ${PLAYBOOKS.industrial.angle}`]);
    expect(briefFrame(r).leadSpoken).toBe("I'd lead with the HVAC job you've described.");
  });

  it('leaves the section out when there is nothing to lead with, and a line past the three shown is never the pick', () => {
    expect(lead(reads({}))).toEqual([]);
    const fourth = groups([gap('A', 1, 65), gap('B', 1, 65), gap('C', 1, 65), gap('D', 60, 65)]);
    expect(lead(reads({ gaps: fourth }))[0]).toBe('Lead with A: they buy none of it');
  });
});

describe('what a brief asks the rep to find out', () => {
  it('asks for everything the money case needs when nothing is known, and nothing once all of it is said', () => {
    expect(stillToFindOut(null)).toHaveLength(6);
    expect(
      stillToFindOut({
        projectType: 'retrofit',
        size: { amount: 120, unit: 'fixtures', said: '120 fixtures' },
        zip: '60540',
        figures: [
          { kind: 'project cost', amount: 60000, said: '$60,000' },
          { kind: 'annual energy spend', amount: 25000, said: '$25,000' },
        ],
        saving: { percent: 30, said: '30%' },
        turn: 1,
      }),
    ).toEqual([]);
  });
});

describe("a brief's money case", () => {
  const job = (over: Partial<JobFacts>): JobFacts => ({ turn: 1, ...over });
  const cost = { kind: 'project cost' as const, amount: 60000, said: 'about $60,000' };
  const spend = { kind: 'annual energy spend' as const, amount: 25000, said: '$25,000 a year' };

  it("works the playbook's example through in code, each input marked as the rep's", () => {
    const c = moneyCase(job({ figures: [cost, spend], saving: { percent: 30, said: 'a 30% reduction' } }));
    expect(caseLines(c)).toEqual([
      'Project cost: $60,000 (your figure)',
      'Energy spend: $25,000 a year (your figure)',
      'Expected saving: 30% of the energy spend (your figure)',
      'Annual saving: $7,500 a year, worked out as 30% of $25,000',
      'Simple payback: 8 years, worked out as $60,000 divided by $7,500, before any incentive',
      'Not counted: any utility incentive, and maintenance savings, which need a basis of their own',
    ]);
    expect(paybackSaid(c)).toBe('On your figures it pays back in 8 years, before any incentive.');
  });

  it('shows only what it has, and works nothing out from a missing input', () => {
    expect(caseLines(moneyCase(job({ figures: [cost] })))).toEqual(['Project cost: $60,000 (your figure)']);
    expect(caseLines(moneyCase(job({ figures: [cost, spend] })))).not.toContainEqual(expect.stringMatching(/payback/i));
    expect(moneyCase(job({ projectType: 'retrofit' }))).toBeNull();
    expect(paybackSaid(moneyCase(job({ figures: [cost] })))).toBeNull();
  });

  it('carries a range from an estimate through to the payback, and names it an estimate', () => {
    const c = moneyCase(job({ figures: [cost, spend], saving: { percent: 30, said: '30%' } }))!;
    const ranged = { ...c, saving: { low: 20, high: 30, kind: 'estimate' as const } };
    const worked = moneyCase(job({ figures: [cost, spend], saving: { percent: 20, said: '20%' } }))!;
    const lines = caseLines({
      ...ranged,
      annualSaving: { low: worked.annualSaving!.low, high: c.annualSaving!.high },
      paybackYears: { low: c.paybackYears!.low, high: worked.paybackYears!.high },
    });
    expect(lines).toContain('Expected saving: 20% to 30% of the energy spend (a published estimate)');
    expect(lines).toContainEqual(expect.stringMatching(/^Simple payback: 8 years to 12 years/));
  });

  it('is on the brief between the lead and the questions, and in the short spoken version', async () => {
    class Reading extends FakeLlmProvider {
      async memoryNote(): Promise<MemoryReading> {
        return {
          note: 'They are preparing a visit.',
          job: {
            figures: [
              { kind: 'project cost', said: '$60,000' },
              { kind: 'annual energy spend', said: '$25,000' },
            ],
            saving: { said: '30%' },
          },
        };
      }
    }
    const r = await pipeline({ answerLlm: new Reading() }).run(
      'brief',
      scopeFromToken('dana'),
      "I'm seeing Williams Collective tomorrow, a $60,000 job, they spend $25,000 a year and expect to save 30%",
      'c1',
    );
    const ids = r.answer?.brief?.sections.map((s) => s.id) ?? [];
    expect(ids.indexOf('case')).toBe(ids.indexOf('lead') + 1);
    expect(r.answer?.spoken).toContain('On your figures it pays back in 8 years, before any incentive.');
    const claims = (r.answer?.factualClaims ?? []).join(' | ');
    for (const f of figures(r.answer?.spoken ?? '')) expect(claims).toContain(f);
  });
});

describe('the selling angle for a customer type', () => {
  it('reads a type written as type and subtype by its head', () => {
    expect(playbookFor('Contractor-Electrical')?.id).toBe('contractor');
    expect(playbookFor('Branch')).toBeNull();
  });
});
