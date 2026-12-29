import { describe, it, expect } from 'vitest';
import {
  deadlinePassed,
  fixedAmountIn,
  INCENTIVE_OPTIONS,
  incentiveLookupOption,
  incentiveQuestion,
  incentivesApply,
  incentivesFrom,
  incentiveSearchQuestion,
  programClosed,
  SAVING_SOURCE_QUESTION,
  VISIT_BRIEF_TOOL,
} from '@nudge/shared';
import type {
  IncentiveFindings,
  IncentiveLookup,
  IncentiveProgram,
  JobFacts,
  MemoryNoteInput,
  MemoryReading,
  SourceLink,
} from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, TradeSearchRequest, TradeSearchResult } from '../src/research/research.provider';
import { incentivePaybackLines, moneyCase } from '../src/answer/money-case';
import { incentiveLines, incentivesFor } from '../src/answer/incentives';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { CacheService } from '../src/cache/cache.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const ASK =
  "I'm seeing Williams Collective tomorrow about a $60,000 LED retrofit of 400 fixtures in 60540. They spend $25,000 a year on lighting and expect to save 40%";
const SEARCHED = [
  'ComEd Energy Efficiency Program pays $25 per fixture for LED fixtures replacing fluorescent ones in business facilities.',
  'Projects over $10,000 need pre-approval before equipment is bought.',
  'The Section 179D deduction covers energy efficient commercial building property.',
  'Nicor Gas rebates cover up to 50% of project cost.',
].join(' ');
const PAGES: SourceLink[] = [
  { name: 'ComEd business rebates', url: 'https://www.comed.com/business-rebates' },
  { name: 'IRS 179D', url: 'https://www.irs.gov/179d' },
  { name: 'A blog', url: 'https://blog.example.org/179d' },
];

const COMED = {
  name: 'ComEd Energy Efficiency Program',
  kind: 'utility',
  url: 'https://www.comed.com/business-rebates',
  qualifies: 'LED fixtures replacing fluorescent ones in business facilities',
  preApproval: 'Projects over $10,000 need pre-approval before equipment is bought',
  amount: 'pays $25 per fixture',
};
const TAX = {
  name: 'Section 179D deduction',
  kind: 'tax',
  url: 'https://www.irs.gov/179d',
  qualifies: 'covers energy efficient commercial building property',
  preApproval: null,
  amount: null,
};

const job = (over: Partial<JobFacts> = {}): JobFacts => ({
  turn: 1,
  projectType: 'retrofit',
  installs: ['led lighting'],
  zip: '60540',
  size: { amount: 400, unit: 'fixtures', said: '400 fixtures' },
  figures: [
    { kind: 'project cost', amount: 60000, said: '$60,000' },
    { kind: 'annual energy spend', amount: 25000, said: '$25,000' },
  ],
  saving: { percent: 40, said: 'save 40%' },
  ...over,
});

// reads the job from the rep's words as the note call would, and the lookup only from words that answer the offer
class JobReader extends FakeLlmProvider {
  quotes = 0;
  constructor(
    private readonly choice: (said: string) => IncentiveLookup | undefined = () => undefined,
    private readonly over: Record<string, unknown> = {},
  ) {
    super();
  }
  async memoryNote(input: MemoryNoteInput): Promise<MemoryReading> {
    const said = input.turns[input.turns.length - 1]?.rep ?? '';
    const lookup = this.choice(said);
    return {
      note: 'They are preparing a visit.',
      job: {
        projectType: 'retrofit',
        installs: ['led lighting'],
        zip: '60540',
        size: { said: '400 fixtures', unit: 'fixtures' },
        figures: [
          { kind: 'project cost', said: '$60,000' },
          { kind: 'annual energy spend', said: '$25,000' },
        ],
        saving: { said: 'save 40%' },
        ...this.over,
        ...(lookup ? { incentiveLookup: lookup } : {}),
      },
    };
  }
  async savingEstimate(): Promise<{ low: number; high: number }> {
    return { low: 40, high: 60 };
  }
  async incentiveQuote({
    searched,
    sources,
  }: {
    job: string;
    searched: string;
    sources: readonly SourceLink[];
  }): Promise<IncentiveProgram[] | null> {
    this.quotes += 1;
    return incentivesFrom(JSON.stringify({ programs: [COMED, TAX] }), searched, sources);
  }
}

class Searching implements ResearchProvider {
  asked: string[] = [];
  async look(): Promise<never> {
    throw new Error('not looked up here');
  }
  async explain(req: TradeSearchRequest): Promise<TradeSearchResult> {
    this.asked.push(req.question);
    return { text: SEARCHED, sources: PAGES };
  }
}

describe('a fixed incentive amount read from a passage', () => {
  it('takes one dollar amount, flat or a fixture, parsed by code', () => {
    expect(fixedAmountIn('pays $25 per fixture')).toEqual({ dollars: 25, per: 'fixture' });
    expect(fixedAmountIn('$40/luminaire')).toEqual({ dollars: 40, per: 'fixture' });
    expect(fixedAmountIn('a $1,500 rebate for a lighting audit')).toEqual({ dollars: 1500, per: 'project' });
  });

  it('takes nothing from a cap, a share, a rate per kilowatt or two amounts', () => {
    expect(fixedAmountIn('up to $25 per fixture')).toBeNull();
    expect(fixedAmountIn('covers 50% of the cost')).toBeNull();
    expect(fixedAmountIn('$0.10 per kWh saved')).toBeNull();
    expect(fixedAmountIn('$25 for a troffer and $40 for a high bay')).toBeNull();
  });
});

describe('the programs read from a search', () => {
  it('keeps a program whose name and passages stand in the text and whose page the search cited', () => {
    const found = incentivesFrom(JSON.stringify({ programs: [COMED, TAX] }), SEARCHED, PAGES);
    expect(found).toHaveLength(2);
    expect(found?.[0]).toMatchObject({ kind: 'utility', amount: { dollars: 25, per: 'fixture' }, preApproval: COMED.preApproval });
    expect(found?.[1]).toMatchObject({ kind: 'tax' });
    expect(found?.[1].amount).toBeUndefined();
  });

  it('drops a program the text does not hold, a page not cited, and a tax provision off an unofficial page', () => {
    const invented = { ...COMED, name: 'Illinois Lighting Bonus' };
    const uncited = { ...COMED, url: 'https://www.comed.com/other' };
    const blogTax = { ...TAX, url: 'https://blog.example.org/179d' };
    const reworded = { ...COMED, qualifies: 'any LED upgrade at a business' };
    expect(incentivesFrom(JSON.stringify({ programs: [invented, uncited, blogTax, reworded] }), SEARCHED, PAGES)).toEqual([]);
    expect(incentivesFrom('not json', SEARCHED, PAGES)).toBeNull();
  });

  it("takes the page's long dashes, curly quotes and bold markers out before a passage is copied, so none reaches the brief", async () => {
    const dash = String.fromCharCode(0x2014);
    const curly = String.fromCharCode(0x2019);
    const page = `ComEd Energy Efficiency Program${dash}business lighting pays $25 per fixture for the customer${curly}s **LED fixtures**.`;
    const research = { look: async () => null, explain: async () => ({ text: page, sources: PAGES }) } as unknown as ResearchProvider;
    const copier = new (class extends FakeLlmProvider {
      async incentiveQuote({ searched, sources }: { job: string; searched: string; sources: readonly SourceLink[] }) {
        const name = searched.slice(0, searched.indexOf(' pays'));
        return incentivesFrom(
          JSON.stringify({ programs: [{ ...COMED, name, qualifies: searched.slice(searched.indexOf('for the')) }] }),
          searched,
          sources,
        );
      }
    })();
    const found = await incentivesFor(job() as JobFacts & { zip: string }, copier, research);
    expect(found?.programs[0].name).toBe('ComEd Energy Efficiency Program, business lighting');
    expect(incentiveLines(found).join(' ')).not.toMatch(new RegExp(`[${dash}${String.fromCharCode(0x2013)}${curly}*]`));
    expect(found?.programs[0].qualifies).toBe("for the customer's LED fixtures.");
  });

  it("keeps the utility's program when the general search came back with only the tax deduction", async () => {
    const asked: string[] = [];
    const taxOnly = SEARCHED.split('. ')
      .filter((s) => s.includes('179D'))
      .join('. ');
    const research = {
      look: async () => null,
      explain: async ({ question }: TradeSearchRequest) => {
        asked.push(question);
        return question.startsWith('Which rebate') ? { text: SEARCHED, sources: [PAGES[0]] } : { text: taxOnly, sources: [PAGES[1]] };
      },
    } as unknown as ResearchProvider;
    const quoter = new (class extends FakeLlmProvider {
      async incentiveQuote({ searched, sources }: { job: string; searched: string; sources: readonly SourceLink[] }) {
        return incentivesFrom(JSON.stringify({ programs: [COMED, TAX] }), searched, sources);
      }
    })();
    const found = await incentivesFor(job() as JobFacts & { zip: string }, quoter, research);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toMatch(/electric utility serving this site.*ZIP code 60540/);
    expect(asked[1]).not.toContain('Williams');
    expect(found?.programs.map((p) => p.kind).sort()).toEqual(['tax', 'utility']);
    expect(found?.sources.map((s) => s.url).sort()).toEqual([PAGES[0].url, PAGES[1].url].sort());
  });

  it('lists a program once when one search names it with its year and the other without', async () => {
    const dated =
      'ComEd Energy Efficiency Program, 2026 Standard Incentives pays $25 per fixture for LED fixtures replacing fluorescent ones in business facilities.';
    const plainName =
      'ComEd Energy Efficiency Program, Standard Incentives pays $25 per fixture for LED fixtures replacing fluorescent ones in business facilities.';
    const research = {
      look: async () => null,
      explain: async ({ question }: TradeSearchRequest) => ({
        text: question.startsWith('Which rebate') ? dated : plainName,
        sources: [PAGES[0]],
      }),
    } as unknown as ResearchProvider;
    const quoter = new (class extends FakeLlmProvider {
      async incentiveQuote({ searched, sources }: { job: string; searched: string; sources: readonly SourceLink[] }) {
        const one = { ...COMED, name: 'ComEd Energy Efficiency Program, 2026 Standard Incentives', preApproval: null };
        const two = { ...COMED, name: 'ComEd Energy Efficiency Program, Standard Incentives', preApproval: null };
        return incentivesFrom(JSON.stringify({ programs: [one, two] }), searched, sources);
      }
    })();
    const found = await incentivesFor(job() as JobFacts & { zip: string }, quoter, research);
    expect(found?.programs).toHaveLength(1);
  });

  it("uses the utility's own page when another page gives the program a different amount, and says so in the section", async () => {
    const text = `${SEARCHED} A rebate blog says the ComEd Energy Efficiency Program pays $20 per fixture.`;
    const research = { look: async () => null, explain: async () => ({ text, sources: PAGES }) } as unknown as ResearchProvider;
    const quoter = new (class extends FakeLlmProvider {
      async incentiveQuote({ searched, sources }: { job: string; searched: string; sources: readonly SourceLink[] }) {
        const blog = { ...COMED, url: PAGES[2].url, amount: 'pays $20 per fixture', preApproval: null, runs: 'ComEd' };
        return incentivesFrom(JSON.stringify({ programs: [blog, { ...COMED, runs: 'ComEd' }] }), searched, sources);
      }
    })();
    const found = await incentivesFor(job() as JobFacts & { zip: string }, quoter, research);
    expect(found?.programs).toHaveLength(1);
    expect(found?.programs[0]).toMatchObject({ url: COMED.url, amount: { dollars: 25, per: 'fixture' } });
    expect(found?.notes).toHaveLength(1);
    expect(found?.notes?.[0]).toMatch(
      /^Sources disagree: .*"pays \$25 per fixture".*"pays \$20 per fixture"\. This uses .*, the utility's own or official page$/,
    );
    expect(incentiveLines(found)).toContain(found?.notes?.[0]);
    expect(found?.sources.map((s) => s.url)).toContain(PAGES[2].url);
  });

  it('keeps a program with a capped amount but counts no amount for it', () => {
    const nicor = {
      ...COMED,
      name: 'Nicor Gas rebates',
      qualifies: 'cover up to 50% of project cost',
      amount: 'up to 50% of project cost',
    };
    expect(incentivesFrom(JSON.stringify({ programs: [nicor] }), SEARCHED, PAGES)?.[0].amount).toBeUndefined();
  });
});

describe('when a brief offers to look up incentives', () => {
  it('offers once the ZIP and what the job installs are known', () => {
    expect(incentivesApply(job())).toBe(true);
    expect(incentivesApply(job({ zip: undefined }))).toBe(false);
    expect(incentivesApply(job({ installs: undefined }))).toBe(false);
  });

  it("takes Yes or No as the button's choice with no reading, and nothing else", () => {
    expect(incentiveLookupOption('Yes')).toBe('yes');
    expect(incentiveLookupOption('no.')).toBe('no');
    expect(incentiveLookupOption('yes, and their sales too')).toBeNull();
    expect(INCENTIVE_OPTIONS).toEqual(['Yes', 'No']);
  });

  it('searches for the job and its ZIP without naming the account, open to a project starting on the day asked', () => {
    const q = incentiveSearchQuestion(job() as JobFacts & { zip: string }, new Date('2026-11-17T10:00:00Z'));
    expect(q).toContain('a retrofit to LED lighting, at a site in ZIP code 60540');
    expect(q).toContain('open to a project starting now');
    expect(q).toContain('Today is November 17, 2026.');
    expect(q).toContain('has ended or no longer takes new projects');
    expect(q).not.toContain('Williams');
  });
});

describe('a program whose deadline has passed', () => {
  const now = new Date('2026-11-17T10:00:00Z');

  it('reads a deadline in each wording a page uses, and only one already past', () => {
    expect(deadlinePassed('construction had to begin on or before June 30, 2026.', now)).toBe(true);
    expect(deadlinePassed('Applications must be received by 31 March 2026', now)).toBe(true);
    expect(deadlinePassed('The offer expires 12/31/2025', now)).toBe(true);
    expect(deadlinePassed('Program closes: 2026-09-30', now)).toBe(true);
    expect(deadlinePassed('Projects must be complete by Dec. 31st, 2026', now)).toBe(false);
    expect(deadlinePassed('runs through November 17, 2026', now)).toBe(false);
    expect(deadlinePassed('placed in service after January 19, 2025, may receive a deduction', now)).toBe(false);
    expect(deadlinePassed('eligible LED retrofits earn eighty cents per watt reduced', now)).toBe(false);
  });

  it('drops a program when any passage kept from its page gives a past deadline', () => {
    const comed = (incentivesFrom(JSON.stringify({ programs: [COMED] }), SEARCHED, PAGES) ?? [])[0];
    const ended: IncentiveProgram = {
      name: '179D',
      kind: 'tax',
      url: PAGES[1].url,
      qualifies: 'construction had to begin on or before June 30, 2026.',
    };
    expect(programClosed(ended, now)).toBe(true);
    expect(programClosed({ ...comed, preApproval: 'Pre-approval applications closed on September 30, 2026' }, now)).toBe(true);
    expect(programClosed({ ...comed, amount: { dollars: 25, per: 'fixture', said: '$25 per fixture until 1/31/2026' } }, now)).toBe(true);
    expect(programClosed(comed, now)).toBe(false);
  });

  it('leaves a program with a past deadline out of the brief, and its page out of the sources', async () => {
    const irs179d: SourceLink = { name: 'IRS 179D', url: 'https://www.irs.gov/179d-ended' };
    const ended = 'Energy Efficient Commercial Buildings Deduction: construction had to begin on or before June 30, 2026.';
    const research = {
      look: async () => null,
      explain: async (): Promise<TradeSearchResult> => ({ text: `${SEARCHED} ${ended}`, sources: [...PAGES, irs179d] }),
    } as unknown as ResearchProvider;
    const quoter = new (class extends FakeLlmProvider {
      async incentiveQuote({ searched, sources }: { job: string; searched: string; sources: readonly SourceLink[] }) {
        const deduction = {
          name: 'Energy Efficient Commercial Buildings Deduction',
          kind: 'tax',
          url: irs179d.url,
          qualifies: 'construction had to begin on or before June 30, 2026.',
          preApproval: null,
          amount: null,
        };
        return incentivesFrom(JSON.stringify({ programs: [COMED, deduction] }), searched, sources);
      }
    })();
    const found = await incentivesFor(job() as JobFacts & { zip: string }, quoter, research, now);
    expect(found?.programs.map((p) => p.name)).toEqual([COMED.name]);
    expect(found?.sources.map((s) => s.url)).not.toContain(irs179d.url);
  });
});

describe('an incentive beside the payback', () => {
  const programs = incentivesFrom(JSON.stringify({ programs: [COMED, TAX] }), SEARCHED, PAGES) ?? [];

  it("works a per-fixture amount over the rep's fixture count, beside the payback and never in it", () => {
    const c = moneyCase(job());
    expect(c?.paybackYears).toEqual({ low: 6, high: 6 });
    expect(incentivePaybackLines(c, programs, job())).toEqual([
      'If ComEd Energy Efficiency Program is approved at $10,000 ($25 a fixture times your 400 fixtures), the payback would be 5 years, worked out as $50,000 divided by $10,000',
    ]);
  });

  it('counts no per-fixture amount without a fixture count, and never a tax provision', () => {
    const bySqFt = job({ size: { amount: 20000, unit: 'sq ft', said: '20,000 square feet' } });
    expect(incentivePaybackLines(moneyCase(bySqFt), programs, bySqFt)).toEqual([]);
    expect(incentivePaybackLines(moneyCase(job()), programs.slice(1), job())).toEqual([]);
  });

  it('names each program in the words of its page, with where and when it was read and the checks it needs', () => {
    const found: IncentiveFindings = { programs, sources: PAGES.slice(0, 2), read: '2026-11-17T10:00:00.000Z', zip: '60540', forJob: 'x' };
    const lines = incentiveLines(found);
    expect(lines[0]).toBe(
      'ComEd Energy Efficiency Program (utility program): "LED fixtures replacing fluorescent ones in business facilities" Pre-approval: "Projects over $10,000 need pre-approval before equipment is bought"',
    );
    expect(lines).toContain(
      'Found by a web search for ZIP 60540 on November 17, 2026, from the pages below. Check with the utility before quoting any figure',
    );
    expect(lines).toContain('Whether the customer can claim a tax provision is for their tax adviser to say');
    expect(incentiveLines({ ...found, programs: [], sources: [] })).toEqual([
      'The web search found no utility incentive or tax program for ZIP 60540 that I could check against its page',
    ]);
  });
});

describe('a visit brief that offers to look up incentives', () => {
  it('asks first, with Yes and No, and builds nothing until the rep answers', async () => {
    const r = await pipeline({ answerLlm: new JobReader() }).run('ask', scopeFromToken('dana'), ASK, 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(incentiveQuestion('60540'));
    expect(r.clarificationOptions).toEqual([...INCENTIVE_OPTIONS]);
    expect(r.answer?.brief).toBeUndefined();
  });

  it('searches on Yes, lists the programs with their pages, and puts the approved payback beside the case', async () => {
    const research = new Searching();
    const p = pipeline({ answerLlm: new JobReader(), research });
    await p.run('yes', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('yes', scopeFromToken('dana'), 'Yes', 'c2');
    expect(r.intent).toBe('visit_brief');
    // one lookup is the general search and the utility's own, asked together
    expect(research.asked).toHaveLength(2);
    expect(research.asked[0]).not.toContain('Williams');
    const sections = r.answer?.brief?.sections ?? [];
    expect(sections.find((s) => s.id === 'incentives')?.lines[0]).toMatch(/^ComEd Energy Efficiency Program \(utility program\)/);
    expect(sections.find((s) => s.id === 'case')?.lines).toContainEqual(
      expect.stringMatching(/^If ComEd Energy Efficiency Program is approved at \$10,000/),
    );
    expect(r.answer?.written).toContain('https://www.comed.com/business-rebates');
    expect(r.answer?.written).not.toContain('https://blog.example.org/179d');
    expect(r.answer?.spoken).toContain('I found 2 incentive programs for ZIP 60540');
  });

  it('builds with no search on No, and asks no more for the conversation', async () => {
    const research = new Searching();
    const p = pipeline({ answerLlm: new JobReader(), research });
    await p.run('no', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('no', scopeFromToken('dana'), 'No', 'c2');
    expect(r.answer?.brief?.sections.some((s) => s.id === 'incentives')).toBe(false);
    const again = await p.run('no', scopeFromToken('dana'), 'Give me a visit brief for Williams Collective', 'c3');
    expect(again.outcome).not.toBe('clarify');
    expect(research.asked).toHaveLength(0);
  });

  it('says so when the search gives nothing back, keeps nothing, and searches again on the next brief', async () => {
    let asked = 0;
    const research = {
      look: async () => null,
      explain: async () => {
        asked += 1;
        return null;
      },
    } as unknown as ResearchProvider;
    const p = pipeline({ answerLlm: new JobReader(), research });
    await p.run('missed', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('missed', scopeFromToken('dana'), 'Yes', 'c2');
    expect(r.answer?.brief?.sections.find((s) => s.id === 'incentives')?.lines).toEqual([
      "The web search for incentives in ZIP 60540 didn't come back in time, so none are listed. Ask for the brief again to search again",
    ]);
    expect(r.answer?.spoken).toContain("The incentive search for ZIP 60540 didn't come back in time.");
    await p.run('missed', scopeFromToken('dana'), 'Give me a visit brief for Williams Collective', 'c3');
    expect(asked).toBe(4);
  });

  it('reads a typed answer with the job, and looks up once for the conversation', async () => {
    const reader = new JobReader((said) => (/look them up/i.test(said) ? 'yes' : undefined));
    const research = new Searching();
    const p = pipeline({ answerLlm: reader, research });
    await p.run('typed', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('typed', scopeFromToken('dana'), 'sure, look them up', 'c2');
    expect(r.answer?.brief?.sections.some((s) => s.id === 'incentives')).toBe(true);
    await p.run('typed', scopeFromToken('dana'), 'Give me a visit brief for Williams Collective', 'c3');
    // one lookup is the general search and the utility's own, asked together
    expect(research.asked).toHaveLength(2);
    expect(reader.quotes).toBe(1);
  });

  it('asks where the saving comes from first, then about incentives, then builds with both', async () => {
    const research = new Searching();
    const p = pipeline({ answerLlm: new JobReader(undefined, { saving: undefined }), research });
    const first = await p.run('both', scopeFromToken('dana'), ASK.replace(' and expect to save 40%', ''), 'c1');
    expect(first.clarificationQuestion).toBe(SAVING_SOURCE_QUESTION);
    const second = await p.run('both', scopeFromToken('dana'), 'Your own estimate', 'c2');
    expect(second.clarificationQuestion).toBe(incentiveQuestion('60540'));
    const r = await p.run('both', scopeFromToken('dana'), 'Yes', 'c3');
    const caseLines = r.answer?.brief?.sections.find((s) => s.id === 'case')?.lines ?? [];
    expect(caseLines).toContainEqual(expect.stringMatching(/my own estimate, not checked against a source/));
    expect(r.answer?.brief?.sections.some((s) => s.id === 'incentives')).toBe(true);
  });
});

describe('the incentive offer made out loud', () => {
  it('is handed to the voice model to ask, and the answer given back to the brief tool resumes the brief', async () => {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const research = new Searching();
    const voice = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new JobReader((said) => (/go ahead/i.test(said) ? 'yes' : undefined))),
      new ValidationService(),
      research,
    );
    const call = (callId: string, asked: string) =>
      voice.executeToolCall(
        scopeFromToken('dana'),
        { sessionId: 'v1', callId, name: VISIT_BRIEF_TOOL, arguments: { customerName: 'Williams Collective', asked } },
        `x-${callId}`,
      );
    const first = await call('c1', ASK);
    expect(first.result.spoken).toBe(incentiveQuestion('60540'));
    const second = await call('c2', 'yeah go ahead');
    expect(second.result.brief?.sections.some((s) => s.id === 'incentives')).toBe(true);
    // one lookup is the general search and the utility's own, asked together
    expect(research.asked).toHaveLength(2);
  });
});
