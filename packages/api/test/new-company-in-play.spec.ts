import { describe, it, expect } from 'vitest';
import {
  companyNamedIn,
  companyNotLookedUp,
  companyPlanQuestion,
  companyTown,
  nameIsAMeasure,
  meansTheCompany,
  withTheFullName,
  whichCompanyAsked,
  withoutWhichCompany,
  saysNo,
  webLookupQuestion,
} from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import type { PipelineResult } from '../src/pipeline/pipeline-result';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import type { InteractionLogWriter } from '../src/common/interaction-log.writer';
import { pipeline as buildPipeline } from './support/pipeline';
import { shownName } from '../src/pipeline/answer-shapes';
import { namesTheTown } from '../src/pipeline/trade-turn';
import { NoResearchProvider } from '../src/research/research.provider';

// the live model hands back the account in play for a company it does not know, and names nobody once no account is in play
class InPlayEcho extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (/Williams Collective/.test(req.text))
      return { ...c, intent: 'revenue_facts', entities: { ...c.entities, customerName: 'Williams Collective' } };
    const inPlay = req.state?.activeCustomer?.name ?? null;
    if (inPlay) return { ...c, intent: 'revenue_facts', requiresClarification: false, entities: { ...c.entities, customerName: inPlay } };
    return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: null } };
  }
}

function pipeline(): PipelineService {
  return buildPipeline({ llm: new InPlayEcho() });
}

async function askedThenYes(
  p: PipelineService,
  session: string,
  scope: ReturnType<typeof scopeFromToken>,
  text: string,
  id: string,
  name: string,
  threadId?: string,
): Promise<PipelineResult> {
  const asked = await p.run(session, scope, text, id, threadId);
  expect(asked.outcome).toBe('clarify');
  expect(asked.answer).toBeNull();
  expect(asked.clarificationQuestion).toBe(webLookupQuestion(name));
  return p.run(session, scope, 'yes', `${id}-yes`, threadId);
}

describe('a company named outside the book is not answered as the account in play', () => {
  it('reads a company before a company word, in either case, and nothing else', () => {
    expect(companyNamedIn('okay big dog im out here huntin ENS electrical whatchu got for me')).toBe('ENS electrical');
    expect(companyNamedIn('what about Acme Supply Co')).toBe('Acme Supply');
    expect(companyNamedIn('how is their electrical side doing')).toBeNull();
    expect(companyNamedIn('do they buy any LED supplies')).toBeNull();
    expect(companyNamedIn('what about their lighting')).toBeNull();
    // typed in lower case, a company has a word of its own where a product is all trade words
    expect(companyNamedIn('okay big dog im out here huntin ens electrical whatchu got for me')).toBe('ens electrical');
    expect(companyNamedIn('what about standard electric')).toBe('standard electric');
    expect(companyNamedIn('what about control systems')).toBeNull();
    expect(companyNamedIn('are they buying fire alarm systems')).toBeNull();
    expect(companyNamedIn('do they need maintenance services')).toBeNull();
    // one case throughout, so the words before a capitalised name stay out of it
    expect(companyNamedIn('How many returns has GREENHECK FAN COMPANY had?')).toBe('GREENHECK FAN COMPANY');
    expect(companyNamedIn('nope, Whitten Solutions')).toBe('Whitten Solutions');
    expect(companyNamedIn('what product lines should whitten solutions be buying')).toBe('whitten solutions');
  });

  it('answers a newly named company from what is published, not as the account in play', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const first = await p.run('ens', s, "What were Williams Collective's sales last year?", 'c1');
    expect(first.resolvedCustomerName).toBe('Williams Collective');
    const r = await askedThenYes(p, 'ens', s, 'okay big dog im out here huntin ENS electrical whatchu got for me', 'c2', 'ENS electrical');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.written ?? '').not.toContain('Williams Collective');
    expect(r.answer?.spoken ?? '').toMatch(/^ENS electrical isn't one of your accounts, so this is from their published pages\./);
  });

  it('says a company the model names is outside the book, then plans from what is published', async () => {
    class NamesIt extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'customer_briefing',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'Standard Electric' },
        };
      }
    }
    const llm = new NamesIt();
    const p = buildPipeline({ llm });
    const r = await askedThenYes(
      p,
      'named',
      scopeFromToken('dana'),
      'im calling on standard electric next, whatchu got',
      'c1',
      'Standard Electric',
    );
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.written ?? '').toMatch(/^Standard Electric isn't one of your accounts, so this is from their published pages\.\n\n/);
  });

  it('asks for the town without a placeholder the model can copy into the profile', () => {
    const asked = companyPlanQuestion('How do I position us against Eaton at Adapta Controls?', 'Adapta Controls');
    expect(asked).not.toMatch(/Town, ST|\bTown\b|\bST\b/);
    expect(asked).toContain('Open with a short profile of Adapta Controls');
    expect(asked).toContain('names no place where the pages give none');
  });

  it('reads the town the search found the company in from the opening paragraph only', () => {
    expect(companyTown('ENS Electrical is based in Macungie, PA and works across the Lehigh Valley.')).toBe('Macungie, PA');
    expect(companyTown('ENS Electrical operates from Macungie, Pennsylvania and publishes residential work.')).toBe(
      'Macungie, Pennsylvania',
    );
    expect(companyTown('Superior Electric is a Vista, CA-based brand that designs replacement parts.')).toBe('Vista, CA');
    expect(
      companyTown('A&B Electric Company, Inc. was founded in 1974 and headquartered in Meridian, MS, with an office in Tuscaloosa, AL.'),
    ).toBe('Meridian, MS');
    expect(companyTown('ENS Electrical is a Macungie, PA electrical contractor run by its owner.')).toBe('Macungie, PA');
    expect(companyTown('Precision Electric, Mishawaka, IN, is a family-owned distributor.')).toBe('Mishawaka, IN');
    expect(companyTown('In Bethlehem, PA, Werkheiser Electric provides residential work.')).toBe('Bethlehem, PA');
    expect(companyTown('A&B Electric Company, Inc. serves Allentown, Bethlehem, Easton and the valley.')).toBeNull();
    expect(companyTown('Allied Electrical Contractors of Houston performs commercial work.')).toBeNull();
    expect(companyTown('Mercury Marine is based in Fond du Lac, Wisconsin, and designs marine propulsion.')).toBe('Fond du Lac, Wisconsin');
    expect(companyTown('Allied Electrical Contractors of Houston, TX performs commercial work.')).toBe('Houston, TX');
    expect(companyTown('Allied does commercial work.\n\nIts yard is based in Houston, TX.')).toBeNull();
  });

  it('never reads a run of states the company works in as its town', () => {
    expect(
      companyTown(
        "Dynalectric's published site describes EMCOR-owned contractors serving markets including Arizona, Colorado, Nevada, Oregon, San Diego, and Washington, D.C.",
      ),
    ).toBeNull();
    expect(companyTown('It works in Arizona, Colorado and Nevada, and is based in Dulles, Virginia.')).toBe('Dulles, Virginia');
    expect(companyTown('Its divisions cover Arizona, Colorado, Nevada and Oregon; it is headquartered in Dulles, VA.')).toBe('Dulles, VA');
    // a town that shares a state's name is still a town where nothing follows it
    expect(companyTown('Capitol Electric is based in Washington, DC and serves federal sites.')).toBe('Washington, DC');
    expect(companyTown('Dynalectric Company is based in Dulles, VA, with divisions in Arizona, Colorado, Nevada.')).toBe('Dulles, VA');
  });

  it('names the town in the opener, so a rep sees which of several companies of that name was found', async () => {
    class Located extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'customer_briefing',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'Superior Electric' },
        };
      }
      override async industry(question: string): ReturnType<FakeLlmProvider['industry']> {
        const a = await super.industry(question);
        return { ...a, written: `Superior Electric is based in Vista, CA and makes replacement parts.\n\n${a.written}` };
      }
    }
    const llm = new Located();
    const p = buildPipeline({ llm });
    const r = await askedThenYes(p, 'town', scopeFromToken('dana'), 'tell me about superior electric', 'c1', 'Superior Electric');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(
      /^Superior Electric in Vista, CA isn't one of your accounts, so this is from their published pages\./,
    );
  });

  it('says the town once when the name asked about already carries it', async () => {
    expect(namesTheTown('WeatherTech facility in Bolingbrook, IL', 'Bolingbrook, IL')).toBe(true);
    expect(namesTheTown('weather tech facility in bolingbrook IL', 'Bolingbrook, IL')).toBe(true);
    expect(namesTheTown('WeatherTech', 'Bolingbrook, IL')).toBe(false);
    expect(namesTheTown('Vistaprint', 'Vista, CA')).toBe(false);
    class InTown extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'customer_briefing',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'Superior Electric in Vista, CA' },
        };
      }
      override async industry(question: string): ReturnType<FakeLlmProvider['industry']> {
        const a = await super.industry(question);
        return { ...a, written: `Superior Electric is based in Vista, CA and makes replacement parts.\n\n${a.written}` };
      }
    }
    const p = buildPipeline({ llm: new InTown() });
    const r = await askedThenYes(
      p,
      'in-town',
      scopeFromToken('dana'),
      'tell me about Superior Electric in Vista, CA',
      'c1',
      'Superior Electric in Vista, CA',
    );
    const lead = (r.answer?.written ?? '').split('\n')[0];
    expect(lead).toContain("isn't one of your accounts");
    expect(lead.match(/Vista/g) ?? []).toHaveLength(1);
  });

  it('spells a company typed in lower case as its published pages do, so initials stay capitals', async () => {
    expect(shownName('vj electric', 'VJ Electric is based in Chesterfield, MI.')).toBe('VJ Electric');
    expect(shownName('vj electric', 'Nothing about them here.')).toBe('Vj Electric');
    expect(shownName('Vj Electric', 'VJ Electric is based in Chesterfield, MI.')).toBe('Vj Electric');
    class Initials extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'customer_briefing',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'vj electric' },
        };
      }
      override async industry(question: string): ReturnType<FakeLlmProvider['industry']> {
        const a = await super.industry(question);
        return { ...a, written: `VJ Electric is based in Chesterfield, MI and wires homes.\n\n${a.written}` };
      }
    }
    const p = buildPipeline({ llm: new Initials() });
    const r = await askedThenYes(p, 'vj', scopeFromToken('dana'), 'tell me about vj electric', 'c1', 'Vj Electric');
    expect(r.answer?.written ?? '').toMatch(
      /^VJ Electric in Chesterfield, MI isn't one of your accounts, so this is from their published pages\./,
    );
  });

  it('says a company is outside the book when the model names it but still asks which account', async () => {
    class NamesButAsks extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'clarification_required',
          requiresClarification: true,
          entities: { ...c.entities, customerName: 'ENS electrical' },
        };
      }
    }
    const llm = new NamesButAsks();
    const p = buildPipeline({ llm });
    const r = await askedThenYes(
      p,
      'asks',
      scopeFromToken('dana'),
      'okay big dog im out here huntin ENS electrical whatchu got for me',
      'c1',
      'ENS electrical',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(/^ENS electrical isn't one of your accounts, so this is from their published pages\./);
  });

  it('keeps the whole name the model read when a trade question names a company with a small word in it', async () => {
    class FilesItAsTrade extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'industry_knowledge',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'A and B Electric' },
        };
      }
    }
    const llm = new FilesItAsTrade();
    const p = buildPipeline({ llm });
    const r = await askedThenYes(p, 'small', scopeFromToken('dana'), 'tell me about a and b electric', 'c1', 'A and B Electric');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(/^A and B Electric isn't one of your accounts/);
  });

  // "needs electrical" was searched as a company, found as a british wholesaler, and the wire advice followed it there
  it('reads a need for a product as a need, not a company', async () => {
    const asked =
      'A customer needs electrical wire for an outdoor installation. What types of wire should I recommend, and what questions should I ask before suggesting a product?';
    expect(companyNamedIn(asked)).toBeNull();
    expect(companyNamedIn('they want electrical cable for the yard')).toBeNull();
    expect(companyNamedIn('my contractor needs electrical supplies by friday')).toBeNull();
    expect(companyNamedIn('calling on ens electrical wire division')).toBe('ens electrical');
    class FilesItAsTrade extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return { ...c, intent: 'industry_knowledge', requiresClarification: false, entities: { ...c.entities, customerName: null } };
      }
    }
    const r = await buildPipeline({ llm: new FilesItAsTrade() }).run('wire', scopeFromToken('dana'), asked, 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').not.toMatch(/isn't one of your accounts/);
  });

  // "the sola hd ups power systems" after a SolaHD answer was searched as a company, and the account in play's profile led it
  it('reads a product line with a trade acronym in lower case as a product, not a company', async () => {
    const asked = 'Tell me more about the sola hd ups power systems';
    expect(companyNamedIn(asked)).toBeNull();
    expect(companyNamedIn('do they buy hd plc control systems')).toBeNull();
    expect(companyNamedIn('calling on ups power systems tomorrow')).toBe('ups power systems');
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('sola', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('sola', s, asked, 'c2');
    expect(r.answer?.written ?? '').not.toMatch(/isn't one of your accounts/);
  });

  // "200 amp electrical painel" was searched as a company called AMP Electrical, and its owners led the panel advice
  it('reads a rating before a company word as a measure, and a misspelt product as a product', async () => {
    const asked = 'A customer is looking for a 200 amp electrical painel. What info do I need to make sure I recommend the rite one?';
    expect(companyNamedIn(asked)).toBeNull();
    expect(companyNamedIn('they need a 200 amp electrical service')).toBeNull();
    expect(companyNamedIn('what does a 3 phase electrical supply need')).toBeNull();
    expect(companyNamedIn('my contractor needs electrical wirng by friday')).toBeNull();
    expect(companyNamedIn('calling on amp electrical tomorrow')).toBe('amp electrical');
    expect(companyNamedIn('what about standard electric')).toBe('standard electric');
    expect(nameIsAMeasure(asked, 'AMP Electrical')).toBe(true);
    expect(nameIsAMeasure('calling on amp electrical tomorrow', 'AMP Electrical')).toBe(false);
    for (const named of [null, 'AMP Electrical']) {
      class FilesItAsTrade extends FakeLlmProvider {
        override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
          const c = await super.classify(req);
          return {
            ...c,
            intent: 'industry_knowledge',
            requiresClarification: false,
            researchSubject: named,
            entities: { ...c.entities, customerName: named },
          };
        }
      }
      const r = await buildPipeline({ llm: new FilesItAsTrade() }).run('amp', scopeFromToken('dana'), asked, 'c1');
      expect(r.outcome).toBe('answered');
      expect(r.answer?.written ?? '').not.toMatch(/isn't one of your accounts/);
    }
  });

  it('answers a company typed in lower case the same way', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('lower', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await askedThenYes(
      p,
      'lower',
      s,
      'okay big dog im out here huntin ens electrical whatchu got for me',
      'c2',
      'Ens Electrical',
    );
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
  });

  it('keeps the account in play for a product named in lower case', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('product', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('product', s, 'what about control systems', 'c2');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('keeps the account in play for a follow-up naming no company', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('follow', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('follow', s, 'and how about the year before', 'c2');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('carries the company just answered about to a shorter form of its name on the next turn', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('held', s, "What were Williams Collective's sales last year?", 'c1');
    await askedThenYes(p, 'held', s, 'okay big dog im out here huntin ENS electrical whatchu got for me', 'c2', 'ENS electrical');
    const r = await p.run('held', s, 'nah i gochu chat we callin on ENS', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.spoken ?? '').toMatch(/^ENS electrical isn't one of your accounts/);
  });

  it('says it could not look up a company outside the book when the search comes back empty, and writes nothing from memory', async () => {
    const llm = new InPlayEcho();
    const asked: string[] = [];
    const industry = llm.industry.bind(llm);
    llm.industry = (question: string) => {
      asked.push(question);
      return industry(question);
    };
    const p = buildPipeline({ llm, tradeSearch: new NoResearchProvider() });
    const s = scopeFromToken('dana');
    const r = await askedThenYes(
      p,
      'unsearched',
      s,
      'okay big dog im out here huntin ENS electrical whatchu got for me',
      'c1',
      'ENS electrical',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toBe(companyNotLookedUp('ENS electrical'));
    expect(r.answer?.spoken).toBe(companyNotLookedUp('ENS electrical'));
    expect(asked).toEqual([]);
    const next = await p.run('unsearched', s, 'Yeah but who are they?', 'c2');
    expect(next.resolvedCustomerName).toBeNull();
  });

  it('says a company named with nothing in play is outside the book, and asks for its profile and then a plan', async () => {
    const r = await askedThenYes(
      pipeline(),
      'fresh',
      scopeFromToken('dana'),
      'okay big dog im out here huntin ENS electrical whatchu got for me',
      'c1',
      'ENS electrical',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.spoken ?? '').toMatch(/^ENS electrical isn't one of your accounts, so this is from their published pages\./);
    expect(r.answer?.written ?? '').toContain('Open with a short profile of ENS electrical');
    expect(r.answer?.written ?? '').toContain('Then a brief call plan');
  });

  it('reads "who are they" after a company outside the book as that company, not the account left in play', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('who', s, "What were Williams Collective's sales last year?", 'c1');
    const looked = await askedThenYes(p, 'who', s, 'Tell me about Werkheiser Electric LLC', 'c2', 'Werkheiser Electric');
    expect(looked.answer?.spoken ?? '').toMatch(/^Werkheiser Electric (?:LLC )?isn't one of your accounts/);
    const r = await p.run('who', s, 'Yeah but who are they?', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.spoken ?? '').toMatch(/^Werkheiser Electric (?:LLC )?isn't one of your accounts/);
    expect(r.answer?.written ?? '').not.toContain('Williams Collective');
  });

  // the browser has no thread for its first message and sends one from the second, and the thread's last account is the one just let go
  it('carries the company with a thread sent, rather than putting back the account it let go', async () => {
    const seen: string[] = [];
    const log: InteractionLogWriter = {
      record: () => undefined,
      lastCustomer: async (_owner, threadId) => {
        seen.push(threadId);
        return { custId: 1, name: 'Williams Collective' };
      },
      madeBy: async () => null,
    };
    const llm = new InPlayEcho();
    const p = buildPipeline({ llm, interactions: log });
    const s = scopeFromToken('dana');
    await p.run('thread', s, "What were Williams Collective's sales last year?", 'c1');
    await askedThenYes(
      p,
      'thread',
      s,
      'okay big dog im out here huntin ENS electrical whatchu got for me',
      'c2',
      'ENS electrical',
      'thread-1',
    );
    const r = await p.run('thread', s, 'nah i gochu chat we callin on ENS', 'c3', 'thread-1');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.spoken ?? '').toMatch(/^ENS electrical isn't one of your accounts/);
    expect(seen).toEqual([]);
  });

  it('asks the search about the company by its full name, since a short form of it finds strangers', () => {
    expect(withTheFullName('nah i gochu chat we callin on ENS', 'ENS electrical')).toBe('nah i gochu chat we callin on ENS electrical');
    expect(withTheFullName('call plan for ENS Electrical', 'ENS electrical')).toBe('call plan for ENS Electrical');
    expect(withTheFullName('what do they buy?', 'ENS electrical')).toBe('what do they buy, about ENS electrical');
    expect(meansTheCompany('we callin on ENS', 'ENS electrical')).toBe(true);
    expect(meansTheCompany('what about their lighting', 'ENS electrical')).toBe(true);
    expect(meansTheCompany('what about Kestrel', 'ENS electrical')).toBe(false);
    expect(meansTheCompany('what about electrical supplies', 'ENS electrical')).toBe(false);
  });

  it('lets the company go once one of their own accounts is named', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('let-go', s, "What were Williams Collective's sales last year?", 'c1');
    await p.run('let-go', s, 'okay big dog im out here huntin ENS electrical whatchu got for me', 'c2');
    const r = await p.run('let-go', s, "What were Williams Collective's sales last year?", 'c3');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('switches to another of their accounts named that way', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('other', s, "What were Williams Collective's sales last year?", 'c1');
    const r = await p.run('other', s, 'ok now what about Singleton Company', 'c2');
    expect(r.resolvedCustomerName).toBe('Singleton Company');
  });
});

describe('a search unsure which company it found asks the rep before the plan', () => {
  const HEDGED = 'Ask them: “Do you mean ENS Electrical in Macungie, PA, or another company with the same name?”';

  it('reads the company out of the Ask them line and strips that line', () => {
    expect(whichCompanyAsked(`ENS Electrical serves the Lehigh Valley.\n\n${HEDGED}`)).toBe('ENS Electrical in Macungie, PA');
    expect(whichCompanyAsked('Ask them: "Which jobs are growing fastest for you right now?"')).toBeNull();
    expect(withoutWhichCompany(`ENS Electrical serves the Lehigh Valley.\n\n${HEDGED}`)).toBe('ENS Electrical serves the Lehigh Valley.');
    expect(saysNo('nah')).toBe(true);
    expect(saysNo('no, I meant Adam Incorporated')).toBe(false);
  });

  class Hedges extends InPlayEcho {
    override async industry(): ReturnType<FakeLlmProvider['industry']> {
      return {
        spoken: `ENS Electrical serves the Lehigh Valley. ${HEDGED}`,
        written: `ENS Electrical serves the Lehigh Valley.\n\n${HEDGED}`,
      };
    }
  }

  function hedging(): PipelineService {
    const llm = new Hedges();
    return buildPipeline({ llm });
  }

  it('asks "did you mean" first, then serves the plan without the question on a yes', async () => {
    const p = hedging();
    const s = scopeFromToken('dana');
    const asked = await askedThenYes(
      p,
      'hedge',
      s,
      'okay big dog im out here huntin ENS electrical whatchu got for me',
      'c1',
      'ENS electrical',
    );
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe('Did you mean ENS Electrical in Macungie, PA?');
    const r = await p.run('hedge', s, 'yes', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toMatch(/^ENS electrical isn't one of your accounts/);
    expect(r.answer?.written ?? '').not.toMatch(/do you mean/i);
  });

  it('asks which company on a no', async () => {
    const p = hedging();
    const s = scopeFromToken('dana');
    await askedThenYes(p, 'hedge-no', s, 'okay big dog im out here huntin ENS electrical whatchu got for me', 'c1', 'ENS electrical');
    const r = await p.run('hedge-no', s, 'nope', 'c2');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toMatch(/^Which company did you mean\?/);
  });
});
