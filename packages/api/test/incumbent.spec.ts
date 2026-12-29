import { describe, it, expect } from 'vitest';
import {
  comparisonPointsFrom,
  dateValue,
  dateWords,
  figuresOf,
  INCUMBENT_TOOL,
  incumbentQuoteBrief,
  incumbentSearchQuestion,
  settle,
} from '@nudge/shared';
import type { ComparisonPoint, IncumbentFindings, JobFacts, MemoryNoteInput, MemoryReading, SourceLink } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, TradeSearchRequest, TradeSearchResult } from '../src/research/research.provider';
import { distributorLines, incumbentAngle, incumbentFor, incumbentLines, incumbentSpoken } from '../src/answer/incumbent';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { toClassification } from '../src/realtime/voice-turn';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const SEARCHED = [
  'Eaton WaveLinx is a wireless lighting control system that commissions from a mobile app (Eaton, March 2025).',
  'Eaton sold its commercial lighting business to Signify on March 2, 2020.',
  'Eaton has a large installed base across commercial buildings.',
  'Acuity nLight AIR needs no control wiring between fixtures, which cuts installation labor (Acuity, 2025).',
  'Acuity nLight AIR supports up to 750 devices per site.',
].join(' ');
const PAGES: SourceLink[] = [
  { name: 'Eaton WaveLinx', url: 'https://www.eaton.com/wavelinx' },
  { name: 'Acuity nLight AIR', url: 'https://www.acuitybrands.com/nlight-air' },
  { name: 'A blog', url: 'https://blog.example.org/controls' },
];
const EATON = {
  passage: 'Eaton WaveLinx is a wireless lighting control system that commissions from a mobile app',
  dated: 'March 2025',
  criterion: 'commissioning and maintenance',
  side: 'incumbent',
  url: PAGES[0].url,
};
const BASE = {
  passage: 'Eaton has a large installed base across commercial buildings',
  criterion: 'installed base',
  side: 'incumbent',
  url: PAGES[0].url,
};
const ACUITY = {
  passage: 'Acuity nLight AIR needs no control wiring between fixtures, which cuts installation labor',
  dated: '2025',
  criterion: 'integration',
  side: 'proposing',
  url: PAGES[1].url,
};

// a distributor is passed in only to check it is never compared, so the maker type is asserted here
const job = (over: Partial<JobFacts> = {}): JobFacts & { incumbent: { name: string; kind: 'maker' } } =>
  ({
    turn: 1,
    installs: ['lighting controls'],
    incumbent: { name: 'Eaton', kind: 'maker' },
    proposing: 'Acuity',
    priorities: ['labor'],
    ...over,
  }) as JobFacts & { incumbent: { name: string; kind: 'maker' } };

const on = (p: Partial<ComparisonPoint> & { passage: string; url: string }): ComparisonPoint => ({
  criterion: 'lifecycle',
  side: 'incumbent',
  ...p,
});

describe('dates and figures read from a passage', () => {
  it('reads the latest year with its month, and an ISO date', () => {
    expect(dateValue('March 2025')).toBe(2025 * 12 + 2);
    expect(dateValue('updated 2019, revised 2023')).toBe(2023 * 12);
    expect(dateValue('2024-07-01')).toBe(2024 * 12 + 6);
    expect(dateValue('no date')).toBeNull();
    expect(dateWords("Eaton's user manual is dated November 2024.")).toBe('November 2024');
    expect(dateWords('2024-07-01')).toBe('July 2024');
    expect(dateWords('updated 2019, revised 2023')).toBe('2023');
    expect(dateWords('no date')).toBeNull();
  });

  it('keeps figures with a unit, a dollar sign or a percent, and never a year or a bare model number', () => {
    expect(figuresOf('rated for 50,000 hours, saves 40% and costs $1,200 since 2019')).toEqual(['$1200', '40%', '50000 hours']);
    expect(figuresOf('the 1734-IE8C module')).toEqual([]);
  });
});

describe('sources that disagree on one point', () => {
  const own = (url: string): boolean => url.includes('eaton.com');

  it("uses the maker's own page over a third party when their figures differ, and says so", () => {
    const done = settle(
      [
        on({ passage: 'rated for 50,000 hours', url: 'https://www.eaton.com/a' }),
        on({ passage: 'lasts 36,000 hours', url: 'https://blog.example.org/b' }),
      ],
      own,
    );
    expect(done.kept.map((p) => p.passage)).toEqual(['rated for 50,000 hours']);
    expect(done.notes[0]).toBe(
      'Sources disagree: Eaton gives "rated for 50,000 hours", and Example gives "lasts 36,000 hours". This uses Eaton, the maker\'s own or official page',
    );
  });

  it('uses the newer of two third parties, and leaves an older page out for a newer one on the same point', () => {
    const third = (): boolean => false;
    const done = settle(
      [
        on({ passage: 'lasts 36,000 hours', url: 'https://a.example.org', dated: '2019' }),
        on({ passage: 'lasts 50,000 hours', url: 'https://b.example.net', dated: '2024' }),
      ],
      third,
    );
    expect(done.kept.map((p) => p.passage)).toEqual(['lasts 50,000 hours']);
    expect(done.notes).toEqual(['An older page is left out: Example (2019), for Example (2024) on the same point']);
  });

  it("never drops the maker's own older page for a newer third party", () => {
    const done = settle(
      [
        on({ passage: 'rated for 50,000 hours', url: 'https://www.eaton.com/a', dated: '2020' }),
        on({ passage: 'rated for 50,000 hours', url: 'https://blog.example.org/b', dated: '2025' }),
      ],
      own,
    );
    expect(done.kept).toHaveLength(2);
    expect(done.notes).toEqual([]);
  });

  it("keeps both and says to check them when neither is newer or the maker's own", () => {
    const done = settle(
      [
        on({ passage: 'lasts 36,000 hours', url: 'https://a.example.org' }),
        on({ passage: 'lasts 50,000 hours', url: 'https://b.example.net' }),
      ],
      own,
    );
    expect(done.kept).toHaveLength(2);
    expect(done.notes[0]).toMatch(/Neither is clearly the newer or the maker's own, so check both before quoting a figure$/);
  });

  it('leaves passages with no figures, or the same figures, alone', () => {
    const done = settle(
      [
        on({ passage: 'easy to commission', url: 'https://a.example.org' }),
        on({ passage: 'simple app setup', url: 'https://b.example.net' }),
      ],
      own,
    );
    expect(done).toEqual({ kept: expect.any(Array), notes: [] });
    expect(done.kept).toHaveLength(2);
  });
});

describe('the comparison read from a search', () => {
  it('keeps a point whose passage stands in the text, whose page was cited and whose side was asked about', () => {
    const found = comparisonPointsFrom(JSON.stringify({ points: [EATON, BASE, ACUITY] }), SEARCHED, PAGES, 'Acuity', 'Eaton');
    expect(found).toHaveLength(3);
    expect(found?.[0]).toMatchObject({ criterion: 'commissioning and maintenance', side: 'incumbent', dated: 'March 2025' });
  });

  it('drops a reworded passage, an uncited page, a criterion off the list, and a proposed side nobody named', () => {
    const reworded = { ...EATON, passage: 'Eaton is the easiest to commission' };
    const uncited = { ...BASE, url: 'https://www.eaton.com/other' };
    const offList = { ...BASE, criterion: 'brand' };
    expect(comparisonPointsFrom(JSON.stringify({ points: [reworded, uncited, offList] }), SEARCHED, PAGES, 'Acuity', 'Eaton')).toEqual([]);
    expect(comparisonPointsFrom(JSON.stringify({ points: [ACUITY] }), SEARCHED, PAGES, null, 'Eaton')).toEqual([]);
    expect(comparisonPointsFrom('not json', SEARCHED, PAGES, null, 'Eaton')).toBeNull();
  });

  it('keeps a fact that is neither a strength nor an edge as a note, and a point with no kind as a strength', () => {
    const sold = { ...BASE, passage: 'Eaton sold its commercial lighting business to Signify on March 2, 2020', kind: 'note' };
    const found = comparisonPointsFrom(JSON.stringify({ points: [sold, { ...EATON, kind: 'other' }] }), SEARCHED, PAGES, 'Acuity', 'Eaton');
    expect(found?.[0].kind).toBe('note');
    expect(found?.[1].kind).toBeUndefined();
  });

  it('drops a note that is advice with no maker in it, or a remark about the sources, and keeps a strength that names no maker', () => {
    const searched = [
      SEARCHED,
      'Local availability and startup capability should be confirmed before specification.',
      "Those capabilities are documented in Eaton's Wiring Manual; the displayed source did not provide a clear issue date.",
      'Its panelboard control removes separate relay cabinets.',
      'Acuity was founded in 2001.',
    ].join(' ');
    const note = (passage: string, side = 'incumbent') => ({ ...BASE, passage, side, kind: 'note' });
    const points = [
      note('Local availability and startup capability should be confirmed before specification'),
      note("Those capabilities are documented in Eaton's Wiring Manual; the displayed source did not provide a clear issue date"),
      note('Acuity was founded in 2001', 'proposing'),
      { ...BASE, passage: 'Its panelboard control removes separate relay cabinets' },
    ];
    const found = comparisonPointsFrom(JSON.stringify({ points }), searched, PAGES, 'Acuity Brands', 'Eaton');
    expect(found?.map((p) => p.passage)).toEqual(['Acuity was founded in 2001', 'Its panelboard control removes separate relay cabinets']);
  });

  it('keeps one point where a passage on the same side holds another word for word', () => {
    const sold = 'Eaton sold its commercial lighting business to Signify on March 2, 2020';
    const searched = `${SEARCHED} Its weaker position is shades: ${sold}.`;
    const points = [
      { ...BASE, passage: sold, kind: 'note' },
      { ...BASE, passage: `Its weaker position is shades: ${sold}`, kind: 'note' },
    ];
    const found = comparisonPointsFrom(JSON.stringify({ points }), searched, PAGES, 'Acuity', 'Eaton');
    expect(found?.map((p) => p.passage)).toEqual([sold]);
  });

  it('drops a passage judging both makers at once, on either side, and keeps it when no maker is proposed', () => {
    const both =
      'Lutron is the stronger full-building architectural lighting-control platform, while Eaton is genuinely strong inside the electrical system';
    const other = 'Eaton can reduce electrical-room equipment, but Lutron offers the broader architectural ecosystem';
    const searched = `${SEARCHED} ${both}. ${other}.`;
    const points = [{ ...BASE, passage: both }, { ...ACUITY, passage: other }, BASE];
    const found = comparisonPointsFrom(JSON.stringify({ points }), searched, PAGES, 'Lutron', 'Eaton');
    expect(found?.map((p) => p.passage)).toEqual([BASE.passage]);
    const alone = comparisonPointsFrom(JSON.stringify({ points: [{ ...BASE, passage: both }] }), searched, PAGES, null, 'Eaton');
    expect(alone?.map((p) => p.passage)).toEqual([both]);
  });

  it('asks the search for facts and no advice, and for no word on a document with no date', () => {
    const q = incumbentSearchQuestion(job());
    expect(q).toContain('saying nothing of a document that shows none');
    expect(q).toContain('no advice on what to check or confirm');
  });

  it("asks the search for no judgement of its own, and the quoting for the fact without the search's judgement of it", () => {
    expect(incumbentSearchQuestion(job())).toContain("no judgement of your own on how far a document's result goes");
    const brief = incumbentQuoteBrief('Eaton', 'Lutron');
    expect(brief).toContain("never the search's own judgement of a fact");
    expect(brief).toContain('where one sentence holds a fact with advice or a judgement, copy only the fact');
  });

  it('keeps the fact cut from a sentence that ends in the judgement, since it still stands in the searched text', () => {
    const fact = "Eaton's April 2016 white paper describes one project cutting commissioning from two weeks to 1.5 days";
    const searched = `${SEARCHED} ${fact}, but that is a specific Eaton case, not a general result.`;
    const found = comparisonPointsFrom(
      JSON.stringify({ points: [{ ...BASE, passage: fact, kind: 'note' }] }),
      searched,
      PAGES,
      'Lutron',
      'Eaton',
    );
    expect(found?.map((p) => p.passage)).toEqual([fact]);
  });

  it('asks the search about the makers and the job, never the account', () => {
    const q = incumbentSearchQuestion(job());
    expect(q).toMatch(/^How does Eaton compare with Acuity for lighting controls on architecture and technical fit/);
    expect(q).toContain('operational risk and switching cost');
  });
});

describe('the section against the incumbent', () => {
  const found: IncumbentFindings = {
    incumbent: 'Eaton',
    proposing: 'Acuity',
    points: comparisonPointsFrom(JSON.stringify({ points: [BASE, EATON, ACUITY] }), SEARCHED, PAGES, 'Acuity', 'Eaton') ?? [],
    notes: [],
    sources: PAGES.slice(0, 2),
    read: '2026-11-18T10:00:00.000Z',
    forJob: 'x',
  };

  it('opens with the angle from the pain point, puts the strengths on that point first, then where the proposed maker can win', () => {
    const lines = incumbentLines(found, job());
    expect(lines[0]).toBe("Angle: you've said labor matters to them, so position installation simplicity, the labor the change saves");
    expect(lines[1]).toBe(
      'Where Eaton is strong, on commissioning and maintenance: "Eaton WaveLinx is a wireless lighting control system that commissions from a mobile app" (March 2025)',
    );
    expect(lines[2]).toMatch(/^Where Eaton is strong, on engineering familiarity and installed base:/);
    expect(lines[3]).toMatch(/^Where Acuity can win, on ease of integration: "Acuity nLight AIR needs no control wiring/);
    expect(lines.at(-1)).toBe(
      "Found by a web search on November 18, 2026, from the pages below. Check the maker's current documents before quoting a figure",
    );
  });

  it('shows a fact about the incumbent ahead of its strengths, and never as one', () => {
    const sold = on({
      passage: 'Eaton sold its commercial lighting business to Signify on March 2, 2020',
      url: PAGES[0].url,
      kind: 'note',
    });
    const lines = incumbentLines({ ...found, points: [...found.points, sold] }, job());
    expect(lines[1]).toBe('Worth knowing about Eaton: "Eaton sold its commercial lighting business to Signify on March 2, 2020"');
    expect(lines.filter((l) => l.startsWith('Where Eaton is strong'))).toHaveLength(2);
  });

  it('says to find the reason they would change when the rep has named no pain point', () => {
    expect(incumbentAngle([])).toBe(
      "Angle: don't try to beat them on every point: find the reason the customer would change, then compare on that",
    );
    expect(incumbentSpoken(found, job({ priorities: [] }))).toBe(
      "Against Eaton, find the reason they'd change first. What they do well is on screen with its pages.",
    );
  });

  it('notes a rival distributor and compares nothing', () => {
    expect(distributorLines(job({ incumbent: { name: 'Crescent', kind: 'distributor' } as never }))).toEqual([
      'They buy from Crescent, another distributor. I only compare makers, so ask what they buy from Crescent and why',
    ]);
    expect(distributorLines(job())).toEqual([]);
  });
});

class Comparing extends FakeLlmProvider {
  quotes = 0;
  constructor(private readonly incumbent: Record<string, unknown> = { name: 'Eaton', kind: 'maker' }) {
    super();
  }
  async memoryNote(input: MemoryNoteInput): Promise<MemoryReading> {
    void input;
    return {
      note: 'They are preparing a visit.',
      job: { installs: ['lighting controls'], priorities: ['labor'], incumbent: this.incumbent, proposing: 'Acuity' },
    };
  }
  async comparisonQuote({
    incumbent,
    searched,
    sources,
    proposing,
  }: {
    incumbent: string;
    proposing: string | null;
    searched: string;
    sources: readonly SourceLink[];
  }) {
    this.quotes += 1;
    return comparisonPointsFrom(JSON.stringify({ points: [EATON, BASE, ACUITY] }), searched, sources, proposing, incumbent);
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

const ASK =
  "I'm seeing Williams Collective tomorrow. They're standardized on Eaton for lighting controls and I want to get Acuity in, labor is their worry";

describe('a visit brief once the rep names the maker the customer is on', () => {
  it('searches with no question first, shows the comparison with its pages, and says the angle out loud', async () => {
    const research = new Searching();
    const r = await pipeline({ answerLlm: new Comparing(), research }).run('ask', scopeFromToken('dana'), ASK, 'c1');
    expect(r.intent).toBe('visit_brief');
    expect(r.outcome).toBe('answered');
    expect(research.asked).toHaveLength(1);
    expect(research.asked[0]).not.toContain('Williams');
    const lines = r.answer?.brief?.sections.find((s) => s.id === 'incumbent')?.lines ?? [];
    expect(lines[0]).toMatch(/^Angle: you've said labor matters/);
    expect(lines).toContainEqual(expect.stringMatching(/^Where Acuity can win, on ease of integration/));
    expect(r.answer?.written).toContain('https://www.acuitybrands.com/nlight-air');
    expect(r.answer?.spoken).toContain('Against Eaton, position installation simplicity');
  });

  it('keeps the comparison for the conversation, so a second brief searches nothing', async () => {
    const research = new Searching();
    const llm = new Comparing();
    const p = pipeline({ answerLlm: llm, research });
    await p.run('again', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('again', scopeFromToken('dana'), 'Give me a visit brief for Williams Collective', 'c2');
    expect(research.asked).toHaveLength(1);
    expect(llm.quotes).toBe(1);
    expect(r.answer?.brief?.sections.some((s) => s.id === 'incumbent')).toBe(true);
  });

  it('searches nothing for a rival distributor, and says why', async () => {
    const research = new Searching();
    const r = await pipeline({ answerLlm: new Comparing({ name: 'Crescent', kind: 'distributor' }), research }).run(
      'dist',
      scopeFromToken('dana'),
      "I'm seeing Williams Collective tomorrow. They buy their lighting controls from Crescent, labor is their worry",
      'c1',
    );
    expect(research.asked).toHaveLength(0);
    expect(r.answer?.brief?.sections.find((s) => s.id === 'incumbent')?.lines).toEqual([
      'They buy from Crescent, another distributor. I only compare makers, so ask what they buy from Crescent and why',
    ]);
  });

  it('says the search gave nothing back when it fails, and builds the rest', async () => {
    const research = { look: async () => null, explain: async () => null } as unknown as ResearchProvider;
    const found = await incumbentFor(job(), new Comparing(), research);
    expect(found).toBeNull();
    const r = await pipeline({ answerLlm: new Comparing(), research }).run('fail', scopeFromToken('dana'), ASK, 'c1');
    expect(r.answer?.brief?.sections.find((s) => s.id === 'incumbent')?.lines).toEqual([
      "The web search on Eaton didn't come back in time, so there's no comparison. Ask for the brief again to search again",
    ]);
  });
});

// the live router reads a brief from "brief me on", which the offline stand-in leaves to other words
class BriefRead extends Comparing {
  async classify(input: Parameters<FakeLlmProvider['classify']>[0]) {
    return { ...(await super.classify(input)), intent: 'visit_brief' as const };
  }
}

describe('a brief asked with the maker and the worry in one message', () => {
  it('is the brief with the comparison, never the card its biggest worry would otherwise ask for', async () => {
    const research = new Searching();
    const llm = new BriefRead();
    const r = await pipeline({ llm, research }).run(
      'one',
      scopeFromToken('dana'),
      "Brief me on Williams Collective. They're standardized on Eaton for lighting controls. Labor is their biggest worry.",
      'c1',
    );
    expect(r.intent).toBe('visit_brief');
    expect(r.answer?.brief?.sections.some((s) => s.id === 'incumbent')).toBe(true);
    expect(research.asked).toHaveLength(1);
  });
});

// the maker named only in the question, as the note's reading takes it
class Named extends Comparing {
  constructor(private readonly reading: Record<string, unknown> | null) {
    super();
  }
  async memoryNote(input: MemoryNoteInput): Promise<MemoryReading> {
    void input;
    return { note: 'They asked how to position against a maker.', job: this.reading };
  }
}

const POSITION = 'How do I position us against Eaton at Williams Collective?';

// the live router marks a comparison's source as the web, which with an account in play would otherwise make it a lookup on the account
class WebSourced extends Named {
  async classify(input: Parameters<FakeLlmProvider['classify']>[0]) {
    return { ...(await super.classify(input)), informationSource: 'web' as const };
  }
}

describe('how to position against the maker the account is on, asked on its own', () => {
  it('gets the comparison alone with its pages and no brief', async () => {
    const research = new Searching();
    const llm = new Named({ incumbent: { name: 'Eaton', kind: 'maker' } });
    const r = await pipeline({ answerLlm: llm, research }).run('pos', scopeFromToken('dana'), POSITION, 'c1');
    expect(r.intent).toBe('against_incumbent');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.brief).toBeUndefined();
    expect(research.asked).toHaveLength(1);
    expect(research.asked[0]).not.toContain('Williams');
    expect(r.answer?.written).toContain('## Williams Collective - against Eaton');
    expect(r.answer?.written).toContain('Where Eaton is strong, on ');
    expect(r.answer?.written).not.toContain('Where Acuity can win');
    expect(r.answer?.written).toContain('https://www.eaton.com/wavelinx');
    expect(r.answer?.spoken).toMatch(/^Against Eaton, find the reason they'd change first\./);
  });

  it('uses the comparison an earlier brief kept, so nothing is searched again', async () => {
    const research = new Searching();
    const llm = new Comparing();
    const p = pipeline({ answerLlm: llm, research });
    await p.run('kept', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('kept', scopeFromToken('dana'), POSITION, 'c2');
    expect(r.intent).toBe('against_incumbent');
    expect(research.asked).toHaveLength(1);
    expect(llm.quotes).toBe(1);
    expect(r.answer?.written).toContain('Where Acuity can win, on ease of integration');
  });

  it('stays the comparison on a follow-up with the account in play, though its source is the web', async () => {
    const research = new Searching();
    const llm = new WebSourced({ incumbent: { name: 'Eaton', kind: 'maker' } });
    const p = pipeline({ answerLlm: llm, classifierLlm: llm, research });
    await p.run('follow', scopeFromToken('dana'), POSITION, 'c1');
    const r = await p.run('follow', scopeFromToken('dana'), 'How do we compete with Eaton there?', 'c2');
    expect(r.intent).toBe('against_incumbent');
    expect(research.asked).toHaveLength(1);
    expect(r.answer?.written).toContain('## Williams Collective - against Eaton');
  });

  it('asks which maker they are on when none is held, and searches nothing', async () => {
    const research = new Searching();
    const r = await pipeline({ answerLlm: new Named(null), research }).run('none', scopeFromToken('dana'), POSITION, 'c1');
    expect(r.intent).toBe('against_incumbent');
    expect(research.asked).toHaveLength(0);
    expect(r.answer?.written).toContain('- Tell me which maker Williams Collective is on today, as in "they\'re standardized on Eaton"');
    expect(r.answer?.spoken).toBe("Which maker is Williams Collective on today? Tell me and I'll compare it.");
  });

  it('compares nothing for a rival distributor, and says why', async () => {
    const research = new Searching();
    const r = await pipeline({ answerLlm: new Named({ incumbent: { name: 'Crescent', kind: 'distributor' } }), research }).run(
      'dist2',
      scopeFromToken('dana'),
      'How do I position us against Crescent at Williams Collective?',
      'c1',
    );
    expect(research.asked).toHaveLength(0);
    expect(r.answer?.written).toContain('- They buy from Crescent, another distributor. I only compare makers');
  });

  it('says the search gave nothing back, and to ask again', async () => {
    const research = { look: async () => null, explain: async () => null } as unknown as ResearchProvider;
    const llm = new Named({ incumbent: { name: 'Eaton', kind: 'maker' } });
    const r = await pipeline({ answerLlm: llm, research }).run('fail2', scopeFromToken('dana'), POSITION, 'c1');
    expect(r.answer?.written).toContain(
      "- The web search on Eaton didn't come back in time, so there's no comparison. Ask me again and I'll search again",
    );
    expect(r.answer?.spoken).toBe("The search on Eaton didn't come back in time.");
  });

  it('goes to the trade when no account is in play, none is named and no maker was read to look up', async () => {
    const research = new Searching();
    const r = await pipeline({ answerLlm: new Named(null), research }).run(
      'general',
      scopeFromToken('dana'),
      'How do we win against Eaton on drives in general?',
      'c1',
    );
    expect(r.intent).toBe('industry_knowledge');
    expect(research.asked).toHaveLength(0);
  });

  it('is reached from the spoken tool, with the account required and the words open', () => {
    const tool = buildRealtimeToolSchemas().find((t) => t.name === INCUMBENT_TOOL);
    expect(tool?.parameters.required).toEqual(['customerName']);
    expect(Object.keys(tool?.parameters.properties ?? {})).toEqual(['customerName', 'asked']);
    const hint = toClassification(
      { sessionId: 'v', callId: 'c', name: INCUMBENT_TOOL, arguments: { customerName: 'Williams Collective', asked: POSITION } },
      POSITION,
    );
    expect(hint?.intent).toBe('against_incumbent');
    expect(hint?.entities.customerName).toBe('Williams Collective');
  });
});
