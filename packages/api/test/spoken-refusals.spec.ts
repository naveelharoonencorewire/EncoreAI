import { describe, it, expect } from 'vitest';
import { asksAboutPayback, correctedNeeds, INDUSTRY_TOOL, makerWordsIn, RECOMMEND_TOOL, RESEARCH_TOOL } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import { RealtimeService, changeInWords, shownOnScreen } from '../src/realtime/realtime.service';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// questions voice can refuse that the typed path answers

class StubProvider implements ResearchProvider {
  readonly seen: ResearchRequest[] = [];
  async look(req: ResearchRequest): Promise<ResearchResult> {
    this.seen.push(req);
    const f: ResearchFinding = {
      claim: 'Quantum is a lighting control and energy management system.',
      tier: 'manufacturer',
      sourceName: 'Lutron',
      url: 'https://www.lutron.com/quantum',
      publishedAt: null,
      fetchedAt: new Date().toISOString(),
    };
    return { findings: [f], message: null };
  }
  async explain(): Promise<null> {
    return null;
  }
}

class TradeLlm extends FakeLlmProvider {
  readonly asked: string[] = [];
  override async industry(question: string) {
    this.asked.push(question);
    return super.industry(question);
  }
}

function service(research: ResearchProvider, llm: FakeLlmProvider = new TradeLlm()): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    research,
  );
}

const dana = scopeFromToken('dana');
const call = (name: string, args: Record<string, unknown>, sessionId = 's1') => ({ sessionId, callId: 'c1', name, arguments: args });

describe('a link asked for after a published answer', () => {
  it('is the pages that answer stood on, with no second search and no question back', async () => {
    const stub = new StubProvider();
    const svc = service(stub);
    const first = await svc.executeToolCall(
      dana,
      call(RESEARCH_TOOL, { subject: 'Lutron Quantum', asked: 'Do Lutron make an energy management system?' }, 'link'),
      'x1',
    );
    expect(first.result.outcome).toBe('answered');
    const link = await svc.executeToolCall(
      dana,
      call(
        RESEARCH_TOOL,
        { subject: 'Lutron Quantum', asked: 'Could you provide me with a link where I could learn more about this?' },
        'link',
      ),
      'x2',
    );
    expect(stub.seen).toHaveLength(1);
    expect(link.result.outcome).toBe('answered');
    expect(link.result.written).toContain('https://www.lutron.com/quantum');
    expect(link.result.spoken).not.toMatch(/https?:/);
  });
});

describe('a published lookup that names nothing to look up', () => {
  it('is answered from the trade rather than searched for and refused', async () => {
    const stub = new StubProvider();
    const llm = new TradeLlm();
    const out = await service(stub, llm).executeToolCall(
      dana,
      call(RESEARCH_TOOL, {
        subject: 'lighting control adoption in commercial properties',
        asked: 'Is this a popular investment that commercial properties are making at the moment?',
      }),
      'x3',
    );
    expect(stub.seen).toHaveLength(0);
    expect(out.result.outcome).toBe('answered');
    // the subject rides beside words that leave it out
    expect(llm.asked[0]).toContain('lighting control adoption in commercial properties');
  });

  it('still searches for a company whose name starts in lower case', async () => {
    const stub = new StubProvider();
    await service(stub).executeToolCall(dana, call(RESEARCH_TOOL, { subject: 'iAutomation' }), 'x4');
    expect(stub.seen).toHaveLength(1);
  });
});

describe('what a system earns back', () => {
  it('reads a comparison of returns as payback', () => {
    expect(asksAboutPayback('would that show similar returns as the Vive system?')).toBe(true);
    expect(asksAboutPayback('what financial benefit could they see from Lutron Vive')).toBe(true);
    expect(asksAboutPayback('does Lutron accept returns')).toBe(false);
  });

  it('stays with the trade when a maker is named beside it', async () => {
    const stub = new StubProvider();
    const out = await service(stub).executeToolCall(
      dana,
      call(INDUSTRY_TOOL, { subject: 'What financial benefit could they see if they installed a Lutron Vive lighting control system?' }),
      'x5',
    );
    expect(stub.seen).toHaveLength(0);
    expect(out.result.outcome).toBe('answered');
  });
});

describe('missing lines with the kinds kept apart, on voice', () => {
  const ASK =
    "Using general electrical-distribution knowledge, which of Williams Collective's missing product lines could fit them, and why? Clearly separate account data, general knowledge, and your inferences.";

  for (const [tool, args] of [
    [INDUSTRY_TOOL, { subject: ASK }],
    [RECOMMEND_TOOL, { customerName: 'Williams Collective', asked: ASK }],
  ] as const) {
    it(`answers in the three parts when the model reaches for ${tool}`, async () => {
      const out = await service(new StubProvider()).executeToolCall(dana, call(tool, args), 'x6');
      expect(out.result.outcome).toBe('answered');
      expect(out.result.written).toContain('### From your own account data');
      expect(out.result.written).toContain('### My inference: why each could fit them');
      expect(out.result.figures.some((f) => /they buy nothing in it/.test(f))).toBe(true);
    });
  }
});

describe('missing lines asked with the account left out of the words', () => {
  // told never to put a customer's name in a trade question, the model sends this one without it, leaving the step no account to answer about
  it('answers about the account the conversation is on', async () => {
    const svc = service(new StubProvider());
    await svc.executeToolCall(dana, call('GetCustomerTrend', { customerName: 'Williams Collective' }, 'carry'), 'x8');
    const subject =
      'Which missing product lines could fit a commercial electrical contractor, and why? Keep account facts separate from general knowledge and inferences.';
    const out = await svc.executeToolCall(dana, call(INDUSTRY_TOOL, { subject }, 'carry'), 'x9');
    expect(out.result.written).toContain('### From your own account data');
    expect(out.custId).not.toBeNull();
  });

  it('answers from the trade when no account has been under discussion', async () => {
    const subject =
      'Which missing product lines could fit a commercial electrical contractor, and why? Keep account facts separate from general knowledge and inferences.';
    const out = await service(new StubProvider()).executeToolCall(dana, call(INDUSTRY_TOOL, { subject }, 'fresh'), 'x10');
    expect(out.result.written).not.toContain('### From your own account data');
  });
});

describe('what is on screen is what voice may say', () => {
  it('serves the dates, the working and the peer basis beside the figures', () => {
    const written = [
      '## DYNALECTRIC COMPANY - over the last year, 1 April 2025 to 31 March 2026',
      '- Year-over-year change: $4,559,740',
      'How the change is worked out:',
      '- Year-over-year change: $15,540,559 - $10,980,819 = $4,559,740',
      '- Lighting: they buy nothing in it (12 similar accounts buy it)',
      '- Lutron: https://www.lutron.com/quantum',
      'They are up year on year.',
    ].join('\n');
    expect(shownOnScreen(written, ['Year-over-year change: $4,559,740'])).toEqual([
      'DYNALECTRIC COMPANY - over the last year, 1 April 2025 to 31 March 2026',
      'Year-over-year change: $15,540,559 - $10,980,819 = $4,559,740',
      'Lighting: they buy nothing in it (12 similar accounts buy it)',
    ]);
  });

  it('adds them to a fact tool result and never to one the model wrote', async () => {
    const svc = service(new StubProvider());
    const trend = await svc.executeToolCall(dana, call('GetCustomerTrend', { customerName: 'Williams Collective' }), 'x7');
    const onScreen = shownOnScreen(trend.result.written, []);
    expect(onScreen.length).toBeGreaterThan(0);
    for (const line of onScreen) expect(trend.result.figures).toContain(changeInWords(line));
  });
});

describe('a bare trade follow-up on voice', () => {
  // the model passes "how long would this system be active for them" as it was said, and alone it gets answered about industrial automation
  it('is asked with the subject of the question before it', async () => {
    class Rewriting extends TradeLlm {
      readonly earlier: string[][] = [];
      async standalone(i: { question: string; earlier: readonly string[] }): Promise<string> {
        this.earlier.push([...i.earlier]);
        return `${i.question} (a lighting control system in a commercial office)`;
      }
    }
    const llm = new Rewriting();
    const svc = service(new StubProvider(), llm);
    await svc.executeToolCall(
      dana,
      call(INDUSTRY_TOOL, { subject: 'roughly what would lighting control cost in a 20,000 square foot commercial office?' }, 'bare'),
      'y1',
    );
    await svc.executeToolCall(
      dana,
      call(INDUSTRY_TOOL, { subject: 'And then how long would this system be active for them?' }, 'bare'),
      'y2',
    );
    expect(llm.earlier.at(-1)).toEqual(['roughly what would lighting control cost in a 20,000 square foot commercial office?']);
    expect(llm.asked.at(-1)).toBe(
      'And then how long would this system be active for them? (a lighting control system in a commercial office)',
    );
  });
});

describe('the trade tool is told to carry the subject', () => {
  it('asks for the question with what it points back to put in', () => {
    const trade = buildRealtimeToolSchemas().find((s) => s.name === INDUSTRY_TOOL);
    expect(trade?.parameters.properties.subject.description).toMatch(/stands on its own/);
  });
});
describe('whether a maker makes a thing', () => {
  // a background search for "Lutron" comes back with its acquisitions and nothing about Quantum
  it('is a question about the thing and not the company news', () => {
    expect(correctedNeeds('background', 'Do Lutron make an energy management system?')).toBe('technical');
    expect(correctedNeeds('background', 'does Siemens offer a lighting control range')).toBe('technical');
    expect(correctedNeeds('background', 'does Lutron have any news this quarter')).toBe('background');
  });
});

describe('the words that name a maker', () => {
  // lighting.philips.com puts "lighting" in the list, and then every lighting question on voice is looked up as a maker's product and refused
  it('are company names and not the words a rep uses about any product', () => {
    expect(makerWordsIn('what payback would a lighting control system have in a USA office with LED fixtures')).toEqual([]);
    expect(makerWordsIn('what does Philips make for offices')).toEqual(['philips']);
    expect(makerWordsIn('is Lutron Vive any good')).toEqual(['lutron']);
  });
});
