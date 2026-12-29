import { describe, it, expect } from 'vitest';
import {
  needsSavingRange,
  percentRangeIn,
  SAVING_SOURCE_OPTIONS,
  SAVING_SOURCE_QUESTION,
  savingEstimateFrom,
  savingJob,
  savingQuoteFrom,
  savingSearchQuestion,
  savingSourceOption,
  VISIT_BRIEF_TOOL,
} from '@nudge/shared';
import type { JobFacts, MemoryNoteInput, MemoryReading, SavingSource, SourceLink } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, TradeSearchRequest, TradeSearchResult } from '../src/research/research.provider';
import { caseLines, moneyCase, paybackSaid } from '../src/answer/money-case';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { CacheService } from '../src/cache/cache.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const ASK = "I'm seeing Williams Collective tomorrow about a $60,000 LED retrofit, and they spend $25,000 a year on lighting";
const SEARCHED = 'LED retrofits in warehouses typically cut lighting energy use by 50% to 70%, and controls can add more.';
const GOV: SourceLink[] = [{ name: 'energy.gov', url: 'https://www.energy.gov/led-lighting' }];
const BLOG: SourceLink = { name: 'A blog', url: 'https://blog.example.org/led' };
const ranges = (...r: { said: string; url: string; dated?: string }[]): string => JSON.stringify({ ranges: r });

const job = (over: Partial<JobFacts> = {}): JobFacts => ({
  turn: 1,
  projectType: 'retrofit',
  installs: ['led lighting'],
  figures: [
    { kind: 'project cost', amount: 60000, said: '$60,000' },
    { kind: 'annual energy spend', amount: 25000, said: '$25,000' },
  ],
  ...over,
});

// reads the job from the rep's words as the note call would, and the saving source only from words that choose one
class JobReader extends FakeLlmProvider {
  estimates = 0;
  readings = 0;
  constructor(private readonly choice: (said: string) => SavingSource | undefined = () => undefined) {
    super();
  }
  async memoryNote(input: MemoryNoteInput): Promise<MemoryReading> {
    this.readings += 1;
    const said = input.turns[input.turns.length - 1]?.rep ?? '';
    const source = this.choice(said);
    return {
      note: 'They are preparing a visit.',
      job: {
        projectType: 'retrofit',
        installs: ['led lighting'],
        figures: [
          { kind: 'project cost', said: '$60,000' },
          { kind: 'annual energy spend', said: '$25,000' },
        ],
        ...(source ? { savingSource: source } : {}),
      },
    };
  }
  async savingEstimate(): Promise<{ low: number; high: number }> {
    this.estimates += 1;
    return { low: 40, high: 60 };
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
    return { text: SEARCHED, sources: [{ name: 'energy.gov', url: 'https://www.energy.gov/led-lighting' }] };
  }
}

describe('pages that give different saving ranges', () => {
  const text = `${SEARCHED} A 2019 guide says retrofits save 50% to 70%. A 2025 blog says LED retrofits cut energy use by 60 to 80 percent.`;
  const both = [...GOV, BLOG];

  it('uses the official page over a newer third party, and says so', () => {
    const quoted = savingQuoteFrom(
      ranges(
        { said: 'cut lighting energy use by 50% to 70%', url: GOV[0].url, dated: 'A 2019 guide' },
        { said: 'LED retrofits cut energy use by 60 to 80 percent', url: BLOG.url, dated: 'A 2025 blog' },
      ),
      text,
      both,
    );
    expect(quoted).toMatchObject({ low: 50, high: 70 });
    expect(quoted?.notes).toHaveLength(1);
    expect(quoted?.notes[0]).toMatch(/^Sources disagree: .* \(2019\), and .* \(2025\)\. This uses .*, the official page$/);
  });

  it('counts the same range written two ways as no clash', () => {
    const quoted = savingQuoteFrom(
      ranges({ said: 'retrofits save 50% to 70%', url: BLOG.url }, { said: 'cut lighting energy use by 50% to 70%', url: GOV[0].url }),
      text,
      both,
    );
    expect(quoted).toEqual({ low: 50, high: 70, notes: [] });
  });

  it('puts what code said about the pages under the expected saving in the case', () => {
    const range = {
      low: 50,
      high: 70,
      source: 'web' as const,
      sources: both,
      read: '2026-11-18T10:00:00.000Z',
      notes: ['Sources disagree: x'],
      forJob: 'x',
    };
    const lines = caseLines(moneyCase(job(), range));
    const at = lines.findIndex((l) => l.startsWith('Expected saving'));
    expect(lines[at + 1]).toBe('Sources disagree: x');
  });
});

describe('a range of percentages read from a quote', () => {
  it('takes one range written any of the usual ways, parsed by code', () => {
    const dash = String.fromCharCode(0x2013);
    expect(percentRangeIn('typically 20% to 30%')).toEqual({ low: 20, high: 30 });
    expect(percentRangeIn('20-30%')).toEqual({ low: 20, high: 30 });
    expect(percentRangeIn(`20${dash}30 percent`)).toEqual({ low: 20, high: 30 });
    expect(percentRangeIn('between 20 and 30 per cent')).toEqual({ low: 20, high: 30 });
  });

  it('takes nothing from one figure, two ranges, a range out of order or two figures joined by and', () => {
    expect(percentRangeIn('about 30%')).toBeNull();
    expect(percentRangeIn('20% to 30% on energy and 10% to 15% on upkeep')).toBeNull();
    expect(percentRangeIn('30% to 20%')).toBeNull();
    expect(percentRangeIn('cut energy 30 and maintenance 20%')).toBeNull();
    expect(percentRangeIn('50% to 120%')).toBeNull();
  });

  it("keeps a quoted range only when the quote stands in the searched text, and an estimate only when it's in order", () => {
    const url = GOV[0].url;
    expect(savingQuoteFrom(ranges({ said: 'cut lighting energy use by 50% to 70%', url }), SEARCHED, GOV)).toEqual({
      low: 50,
      high: 70,
      notes: [],
    });
    expect(savingQuoteFrom(ranges({ said: 'cut energy use by 60% to 80%', url }), SEARCHED, GOV)).toBeNull();
    expect(savingQuoteFrom(ranges({ said: 'cut lighting energy use by 50% to 70%', url: BLOG.url }), SEARCHED, GOV)).toBeNull();
    expect(savingQuoteFrom(ranges(), SEARCHED, GOV)).toBeNull();
    expect(savingEstimateFrom('{"low": 40, "high": 60}')).toEqual({ low: 40, high: 60 });
    expect(savingEstimateFrom('{"low": 60, "high": 40}')).toBeNull();
    expect(savingEstimateFrom('{"low": null, "high": null}')).toBeNull();
  });
});

describe('when a brief asks where the saving comes from', () => {
  it('asks only when a saving would give a payback: the installs and the energy spend known, and no saving said', () => {
    expect(needsSavingRange(job())).toBe(true);
    expect(needsSavingRange(job({ saving: { percent: 30, said: '30%' } }))).toBe(false);
    expect(needsSavingRange(job({ installs: undefined }))).toBe(false);
    expect(needsSavingRange(job({ figures: [{ kind: 'project cost', amount: 60000, said: '$60,000' }] }))).toBe(false);
    expect(needsSavingRange(null)).toBe(false);
  });

  it("takes a button's label as the choice with no reading, and nothing else", () => {
    expect(savingSourceOption('Your own estimate')).toBe('own estimate');
    expect(savingSourceOption('search the web.')).toBe('web');
    expect(savingSourceOption('search the web for their energy use')).toBeNull();
    expect(SAVING_SOURCE_OPTIONS).toHaveLength(2);
  });

  it('describes the job to the estimate and the search without naming the account', () => {
    expect(savingJob(job({ vertical: 'warehouse' }))).toBe('a retrofit to LED lighting in a warehouse');
    expect(savingSearchQuestion(job())).toContain('a retrofit to LED lighting');
  });
});

describe('a money case on a saving the rep did not give', () => {
  it("names the model's own range as its estimate, not checked against a source, and works the payback over the range", () => {
    const c = moneyCase(job(), { low: 40, high: 60, source: 'own estimate', forJob: 'x' });
    const lines = caseLines(c);
    expect(lines).toContain('Expected saving: 40% to 60% of the energy spend (my own estimate, not checked against a source)');
    expect(lines).toContain('Annual saving: $10,000 to $15,000 a year, worked out as 40% to 60% of $25,000');
    expect(lines).toContainEqual(expect.stringMatching(/^Simple payback: 4 years to 6 years, worked out as \$60,000 divided by/));
    expect(paybackSaid(c)).toBe(
      'On your figures and my own estimate of a 40% to 60% saving, it pays back in 4 years to 6 years, before any incentive.',
    );
  });

  it("puts the rep's own saving before any range", () => {
    const c = moneyCase(job({ saving: { percent: 30, said: '30%' } }), { low: 40, high: 60, source: 'own estimate', forJob: 'x' });
    expect(c?.saving).toEqual({ low: 30, high: 30, kind: 'rep' });
  });
});

describe('a visit brief whose saving the rep is asked about', () => {
  it('asks first, with two buttons, and builds nothing until the rep chooses', async () => {
    const r = await pipeline({ answerLlm: new JobReader() }).run('ask', scopeFromToken('dana'), ASK, 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(SAVING_SOURCE_QUESTION);
    expect(r.clarificationOptions).toEqual([...SAVING_SOURCE_OPTIONS]);
    expect(r.answer?.brief).toBeUndefined();
  });

  it('searches the web on the button, and shows the range with the page it came from and the day it was read', async () => {
    const research = new Searching();
    const p = pipeline({ answerLlm: new JobReader(), research });
    await p.run('web', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('web', scopeFromToken('dana'), 'Search the web', 'c2');
    expect(r.intent).toBe('visit_brief');
    expect(research.asked).toHaveLength(1);
    expect(research.asked[0]).not.toContain('Williams');
    const caseSection = r.answer?.brief?.sections.find((s) => s.id === 'case')?.lines ?? [];
    expect(caseSection).toContainEqual(
      expect.stringMatching(/^Expected saving: 50% to 70% of the energy spend \(a published estimate from the page below, read /),
    );
    expect(r.answer?.written).toContain('https://www.energy.gov/led-lighting');
    expect(r.answer?.spoken).toContain('On your figures and a published saving of 50% to 70%, it pays back in');
  });

  it('reads a typed answer with the job, keeps the choice, and works it out once for the conversation', async () => {
    const reader = new JobReader((said) => (/what you know/i.test(said) ? 'own estimate' : undefined));
    const p = pipeline({ answerLlm: reader });
    await p.run('own', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('own', scopeFromToken('dana'), "just use what you know, that's fine", 'c2');
    expect(r.answer?.brief?.sections.find((s) => s.id === 'case')?.lines).toContain(
      'Expected saving: 40% to 60% of the energy spend (my own estimate, not checked against a source)',
    );
    const again = await p.run('own', scopeFromToken('dana'), 'Give me a visit brief for Williams Collective', 'c3');
    expect(again.outcome).not.toBe('clarify');
    expect(again.answer?.brief).toBeDefined();
    expect(reader.estimates).toBe(1);
  });

  it('still asks when the reading took a choice the rep never made, and takes the one they make in reply', async () => {
    const research = new Searching();
    const p = pipeline({ answerLlm: new JobReader(() => 'web'), research });
    const asked = await p.run('unasked', scopeFromToken('dana'), ASK, 'c1');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe(SAVING_SOURCE_QUESTION);
    expect(research.asked).toHaveLength(0);
    const r = await p.run('unasked', scopeFromToken('dana'), 'go and look it up online', 'c2');
    expect(r.intent).toBe('visit_brief');
    expect(research.asked).toHaveLength(1);
  });

  it('takes the number of a button as that button', async () => {
    const research = new Searching();
    const p = pipeline({ answerLlm: new JobReader(), research });
    await p.run('number', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('number', scopeFromToken('dana'), '2', 'c2');
    expect(r.intent).toBe('visit_brief');
    expect(research.asked).toHaveLength(1);
  });

  it('answers a reply that chooses neither as the new question it is, and asks no more', async () => {
    const p = pipeline({ answerLlm: new JobReader() });
    await p.run('neither', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('neither', scopeFromToken('dana'), 'What were their sales last year?', 'c2');
    expect(r.intent).not.toBe('visit_brief');
    expect(r.clarificationQuestion).not.toBe(SAVING_SOURCE_QUESTION);
  });
});

describe('the saving question asked out loud', () => {
  function service(reader: JobReader, research: ResearchProvider): RealtimeService {
    const data = new MockDataProvider();
    const cache = new CacheService();
    return new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(reader),
      new ValidationService(),
      research,
    );
  }

  it('is handed to the voice model to ask, and the answer given back to the brief tool resumes the brief', async () => {
    const research = new Searching();
    const voice = service(new JobReader((said) => (/online/i.test(said) ? 'web' : undefined)), research);
    const call = (callId: string, asked: string) =>
      voice.executeToolCall(
        scopeFromToken('dana'),
        { sessionId: 'v1', callId, name: VISIT_BRIEF_TOOL, arguments: { customerName: 'Williams Collective', asked } },
        `x-${callId}`,
      );
    const first = await call('c1', ASK);
    expect(first.result.spoken).toBe(SAVING_SOURCE_QUESTION);
    expect(first.result.brief).toBeUndefined();
    const second = await call('c2', 'look it up online');
    expect(second.intent).toBe('visit_brief');
    expect(second.result.brief?.sections.find((s) => s.id === 'case')?.lines).toContainEqual(expect.stringMatching(/50% to 70%/));
    expect(research.asked).toHaveLength(1);
  });

  it('tells the voice model to ask in its own words and send the answer back', () => {
    const schema = buildRealtimeToolSchemas().find((s) => s.name === VISIT_BRIEF_TOOL);
    expect(schema?.description).toContain('ask the rep that in your own words, then call it again with their answer in asked');
  });
});
