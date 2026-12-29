import { describe, it, expect } from 'vitest';
import { NOTHING_FOUND, subjectReadingFrom } from '@nudge/shared';
import type { SubjectInput, SubjectReading } from '@nudge/shared';
import type { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { ConversationStateStore } from '../src/conversation/state.store';
import { pipeline as buildPipeline } from './support/pipeline';

// the live model files "any news on graybar" as research, and the capitals the word rules look for aren't there
class ReadsALookup extends FakeLlmProvider {
  readonly read: SubjectInput[] = [];
  constructor(private readonly reading: SubjectReading | null) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const subject = /news on (.+)$/i.exec(req.text)?.[1] ?? null;
    if (!subject) return c;
    return {
      ...c,
      intent: 'research',
      researchSubject: subject,
      researchNeeds: 'background',
      researchSite: null,
      requiresClarification: false,
      entities: { ...c.entities, customerName: null },
    };
  }
  async subjectReading(input: SubjectInput): Promise<SubjectReading | null> {
    this.read.push(input);
    return this.reading;
  }
}

class Searched extends NoResearchProvider {
  readonly asked: string[] = [];
  constructor(private readonly finds: boolean) {
    super();
  }
  override async look(req: ResearchRequest): Promise<ResearchResult> {
    this.asked.push(req.subject);
    if (!this.finds) return { findings: [], message: null };
    const claim = `Trade Weekly reports ${req.subject.replace(/\b\w/g, (l) => l.toUpperCase())} opened a new branch this year.`;
    return {
      findings: [
        {
          claim,
          tier: 'trade_press',
          sourceName: 'Trade Weekly',
          url: 'https://example.com/a',
          publishedAt: null,
          fetchedAt: new Date().toISOString(),
        },
      ],
      message: null,
    };
  }
}

function build(
  reading: SubjectReading | null,
  finds = true,
): {
  run: (q: string) => ReturnType<PipelineService['run']>;
  llm: ReadsALookup;
  research: Searched;
  states: ConversationStateStore;
} {
  const llm = new ReadsALookup(reading);
  const research = new Searched(finds);
  const states = new ConversationStateStore();
  const p = buildPipeline({ llm, research, state: states });
  let n = 0;
  return { run: (q) => p.run('lower-company', scopeFromToken('dana'), q, `c${++n}`), llm, research, states };
}

describe('a company typed in lower case is still looked up', () => {
  it('keeps research when the words are read as naming a company', async () => {
    const { run, research } = build({ about: 'company', name: 'graybar' });
    const r = await run('any news on graybar');
    expect(r.intent).toBe('research');
    expect(research.asked).toEqual(['graybar']);
  });

  it('takes the company the answer names as who "them" means next', async () => {
    const { run, states } = build({ about: 'company', name: 'graybar' });
    await run('any news on graybar');
    expect(states.getOrCreate('lower-company', scopeFromToken('dana')).outsideCompany).toBe('Graybar');
  });

  it('answers a product line typed in lower case from the trade', async () => {
    // a line from a maker known by name, as sola hd is, is looked up like any other maker, so this one is from no maker known
    const { run, research } = build({ about: 'product', name: 'brightline ups' });
    const r = await run('any news on brightline ups');
    expect(r.intent).toBe('industry_knowledge');
    expect(research.asked).toEqual([]);
  });

  it('answers from the trade when a company typed in lower case is looked up and nothing is found', async () => {
    const { run, research } = build({ about: 'company', name: 'espinal sytems' }, false);
    const r = await run('any news on espinal sytems');
    expect(research.asked).toEqual(['espinal sytems']);
    expect(r.spans.some((s) => s.detail?.includes('as typed, so it went to the trade'))).toBe(true);
    expect(r.answer?.spoken).not.toContain(NOTHING_FOUND);
  });

  it('answers from the trade when the words are read as naming nothing', async () => {
    const { run, research } = build({ about: 'trade', name: null });
    const r = await run('any news on lighting controls');
    expect(r.intent).toBe('industry_knowledge');
    expect(research.asked).toEqual([]);
  });

  it('answers from the trade when no reading comes back', async () => {
    const { run, research } = build(null);
    const r = await run('any news on graybar');
    expect(r.intent).toBe('industry_knowledge');
    expect(research.asked).toEqual([]);
  });

  it('gives the reading the questions before this one, not this one', async () => {
    const { run, llm } = build({ about: 'company', name: 'graybar' });
    await run('any news on graybar');
    await run('any news on ohio valley electric');
    expect(llm.read.at(-1)).toMatchObject({ question: 'any news on ohio valley electric', earlier: ['any news on graybar'] });
  });

  it('asks nothing when the words already name something capitalised', async () => {
    const { run, llm } = build({ about: 'company', name: 'Graybar' });
    await run('any news on Graybar');
    expect(llm.read).toEqual([]);
  });
});

// the live model writes the account's own spelling into the subject, so the account is found and nothing published is
class CorrectsTheName extends ReadsALookup {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return /wiliams colective/i.test(req.text) ? { ...c, researchSubject: 'Williams Collective' } : c;
  }
}

describe('an account of theirs with nothing published about it', () => {
  function corrected(): { run: (q: string) => ReturnType<PipelineService['run']>; research: Searched } {
    const research = new Searched(false);
    const p = buildPipeline({
      llm: new CorrectsTheName({ about: 'company', name: 'wiliams colective' }),
      research,
      state: new ConversationStateStore(),
    });
    let n = 0;
    return { run: (q) => p.run('nothing-published', scopeFromToken('dana'), q, `n${++n}`), research };
  }

  it('says nothing was found and offers their figures, naming the account it took the words for', async () => {
    const { run, research } = corrected();
    const r = await run('any news on wiliams colective');
    expect(research.asked).toEqual(['Williams Collective']);
    expect(r.answer?.spoken ?? '').not.toContain(NOTHING_FOUND);
    expect(r.clarificationQuestion).toBe(
      "I couldn't find anything published about Williams Collective, but Williams Collective is one of your accounts. Do you want their figures?",
    );
    expect(r.clarificationOptions).toEqual(['Their figures']);
  });

  it('gives the briefing on a yes', async () => {
    const { run } = corrected();
    await run('any news on wiliams colective');
    const r = await run('yes');
    expect(r.intent).toBe('customer_briefing');
    expect(r.answer?.written ?? '').toContain('Williams Collective');
  });
});

describe('the reading of what a question is about', () => {
  it('takes only a known kind, with a name or null', () => {
    expect(subjectReadingFrom('{"about":"company","name":" graybar "}')).toEqual({ about: 'company', name: 'graybar' });
    expect(subjectReadingFrom('{"about":"trade","name":""}')).toEqual({ about: 'trade', name: null });
    expect(subjectReadingFrom('{"about":"maybe","name":"x"}')).toBeNull();
    expect(subjectReadingFrom('not json')).toBeNull();
  });
});
