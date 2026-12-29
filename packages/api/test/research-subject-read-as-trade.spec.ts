import { describe, expect, it } from 'vitest';
import type { SubjectInput, SubjectReading } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const ASKED = 'search the web for what changed about GFCI protection in the 2023 NEC';
const AS_A_SPEC = 'what changed about GFCI protection in the 2023 NEC?';

// the live classifier files a code question as research on "GFCI protection", background when the web is named and technical when it isn't
class ResearchOnACode extends FakeLlmProvider {
  readonly read: SubjectInput[] = [];
  readonly traded: string[] = [];
  constructor(private readonly reading: SubjectReading | null) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (!/GFCI protection/.test(req.text)) return c;
    return {
      ...c,
      intent: 'research',
      researchSubject: 'GFCI protection',
      researchNeeds: req.text === AS_A_SPEC ? 'technical' : 'background',
      researchSite: null,
      requiresClarification: false,
      entities: { ...c.entities, customerName: null },
    };
  }
  async subjectReading(input: SubjectInput): Promise<SubjectReading | null> {
    this.read.push(input);
    return this.reading;
  }
  override async industry(question: string): ReturnType<FakeLlmProvider['industry']> {
    this.traded.push(question);
    return super.industry(question);
  }
}

class Looked extends NoResearchProvider {
  readonly looked: string[] = [];
  override async look(req: ResearchRequest): Promise<ResearchResult> {
    this.looked.push(req.subject);
    return super.look(req);
  }
}

async function asked(reading: SubjectReading | null, text = ASKED) {
  const llm = new ResearchOnACode(reading);
  const research = new Looked();
  const r = await pipeline({ llm, research }).run(`code-${reading?.about ?? 'none'}`, scopeFromToken('dana'), text, 'c1');
  return { r, llm, research };
}

describe('a typed research subject the model reads as the trade', () => {
  it('is answered from the trade as asked, with no company profile or call plan', async () => {
    const { r, llm } = await asked({ about: 'trade', name: null });
    expect(llm.read.map((i) => i.question)).toEqual([ASKED]);
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').not.toMatch(/isn't one of your accounts/);
    expect(llm.traded).toEqual([ASKED]);
  });

  it('is still profiled as a company when the model reads one, or gives no reading', async () => {
    for (const reading of [{ about: 'company', name: 'GFCI protection' } as SubjectReading, null]) {
      const { r, llm } = await asked(reading);
      expect(llm.traded).toHaveLength(1);
      expect(llm.traded[0]).toMatch(/Open with a short profile of GFCI protection/);
      expect(r.answer?.written ?? '').toMatch(/isn't one of your accounts/);
    }
  });

  // the spec search runs at high effort under a 90 second limit, which a question about a code reached
  it('asked as a spec, goes to the trade search and not the product search', async () => {
    const { r, llm, research } = await asked({ about: 'trade', name: null }, AS_A_SPEC);
    expect(llm.read.map((i) => i.question)).toEqual([AS_A_SPEC]);
    expect(research.looked).toEqual([]);
    expect(llm.traded).toEqual([AS_A_SPEC]);
    expect(r.outcome).toBe('answered');
  });

  it('asked as a spec about a product the model names, is still looked up as a spec', async () => {
    const { llm, research } = await asked({ about: 'product', name: 'GFCI protection' }, AS_A_SPEC);
    expect(research.looked).toEqual(['GFCI protection']);
    expect(llm.traded).toEqual([]);
  });
});
