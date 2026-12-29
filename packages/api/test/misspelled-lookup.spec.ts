import { describe, it, expect } from 'vitest';
import { nameWindowsIn } from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// the live model reads "any news on X" as a lookup and hands back X as typed, misspelling and case included
class ReadsALookup extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const subject = /news on (.+)$/i.exec(req.text)?.[1] ?? null;
    if (!subject) return c;
    return {
      ...c,
      intent: 'research',
      researchSubject: subject,
      researchNeeds: 'background',
      // the option offered reads "Singleton Company (Engineering)", and the model takes the type for a site
      researchSite: req.state?.pendingClarification?.candidates?.length ? 'Engineering' : null,
      requiresClarification: false,
      entities: { ...c.entities, customerName: null },
    };
  }
}

class Searched extends NoResearchProvider {
  readonly asked: string[] = [];
  readonly sites: (string | null | undefined)[] = [];
  override async look(req: ResearchRequest): Promise<ResearchResult> {
    this.asked.push(req.subject);
    this.sites.push(req.site);
    return super.look(req);
  }
}

function build(): { pipeline: PipelineService; research: Searched } {
  const llm = new ReadsALookup();
  const research = new Searched();
  const pipeline = buildPipeline({ llm, research });
  return { pipeline, research };
}

describe('a lookup naming an account misspelled or in lower case asks before searching the web', () => {
  it('reads runs of words as names to try, a capitalised one only whole', () => {
    expect(nameWindowsIn('any news on espinal sytems')).toContain('espinal sytems');
    expect(nameWindowsIn('Espinal sytems news')).toContain('espinal sytems');
    expect(nameWindowsIn('how is AMADA MARVEL INC doing')).toEqual(['AMADA MARVEL INC']);
    expect(nameWindowsIn('what about their lighting')).toEqual([]);
  });

  it('offers the account back for a misspelling typed in lower case, and searches nothing', async () => {
    const { pipeline, research } = build();
    const r = await pipeline.run('lower', scopeFromToken('dana'), 'any news on singelton company', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toMatch(/^Did you mean Singleton Company/);
    expect(research.asked).toEqual([]);
  });

  it('offers the account back for a capitalised misspelling, and searches nothing', async () => {
    const { pipeline, research } = build();
    const r = await pipeline.run('caps', scopeFromToken('dana'), 'any news on Singelton Company', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toMatch(/^Did you mean Singleton Company/);
    expect(research.asked).toEqual([]);
  });

  it('searches by the account name once the offer is taken, without asking which source again', async () => {
    const { pipeline, research } = build();
    const s = scopeFromToken('dana');
    await pipeline.run('yes', s, 'any news on singelton company', 'c1');
    await pipeline.run('yes', s, 'yes', 'c2');
    expect(research.asked).toEqual(['Singleton Company']);
    expect(research.sites).toEqual([null]);
  });

  it('searches a company that is nowhere near their book as it was named', async () => {
    const { pipeline, research } = build();
    await pipeline.run('stranger', scopeFromToken('dana'), 'any news on Kestrel Electrical', 'c1');
    expect(research.asked).toEqual(['Kestrel Electrical']);
  });
});
