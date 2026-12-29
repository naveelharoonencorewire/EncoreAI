import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  BASIS_HEADING,
  INDUSTRY_BASIS,
  INDUSTRY_BRIEF,
  INDUSTRY_TOOL,
  splitBasis,
  TRADE_FORM_MARKER,
  TRADE_SEARCH_BRIEF,
  WEB_RESEARCH_BASIS,
  withBasis,
  withoutLongDashes,
} from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeInstructions, buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import type { TradeSearchResult } from '../src/research/research.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// a question about a kind of business has no company to research and no figure of theirs, and must not be refused as unsourceable

const scope = scopeFromToken('dana');

// the offline classifier takes "tire" and "food" for a customer, which the real one does not, and a name outside the book is now asked about first
class Trade extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return c.intent === 'industry_knowledge' ? { ...c, entities: { ...c.entities, customerName: null } } : c;
  }
}
const trade = (): ReturnType<typeof pipeline> => pipeline({ llm: new Trade() });

describe('a question about a trade is answered rather than refused', () => {
  it('answers what a kind of manufacturer worries about', async () => {
    const r = await trade().run(
      'i1',
      scope,
      'what common problems do tire manufacturers face that automation could help with',
      randomUUID(),
    );
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('industry_knowledge');
    expect(r.answer?.spoken.length).toBeGreaterThan(20);
  });

  it('marks it as resting on nothing of theirs', async () => {
    const r = await pipeline().run('i2', scope, 'what is the typical payback on a lighting control system', randomUUID());
    expect(r.answer?.written).toContain(`${BASIS_HEADING} ${INDUSTRY_BASIS}`);
  });

  it('carries no figure of theirs, so there is nothing for the validator to trace', async () => {
    const r = await trade().run('i3', scope, 'what do food plants usually spend on maintenance', randomUUID());
    expect(r.answer?.factualClaims).toEqual([]);
  });

  it('leaves a named company to research', async () => {
    const r = await pipeline().run('i4', scope, 'any news about Williams Collective', randomUUID());
    expect(r.intent).toBe('research');
  });

  it('leaves a question about their own figures alone', async () => {
    const r = await pipeline().run('i5', scope, 'what were the sales for Williams Collective', randomUUID());
    expect(r.intent).not.toBe('industry_knowledge');
  });
});

describe('the marker is a badge and not a sentence', () => {
  it('comes off the answer before it is displayed', () => {
    const { body, basis } = splitBasis(withBasis('Plants of that kind run on drives and sensors.'));
    expect(body).toBe('Plants of that kind run on drives and sensors.');
    expect(basis).toBe(INDUSTRY_BASIS);
  });

  it('leaves an ordinary answer untouched', () => {
    const { body, basis } = splitBasis('## ACME\n- Sales this year: $1');
    expect(body).toBe('## ACME\n- Sales this year: $1');
    expect(basis).toBeNull();
  });

  // a spoken disclaimer says the same thing turn after turn, so the pill carries the labelling alone
  it('tells the model to leave the labelling to the pill', () => {
    expect(INDUSTRY_BRIEF).toContain('Do not label the answer or disclaim it');
    expect(INDUSTRY_BRIEF).toContain('never quote a figure as though it came from their system');
  });

  it('tells both briefs that 179D has ended, and to offer only what is open to work starting now', () => {
    for (const brief of [INDUSTRY_BRIEF, TRADE_SEARCH_BRIEF]) {
      expect(brief).toContain('Offer a tax deduction, credit or incentive only as open to work starting now.');
      expect(brief).toContain('construction begins after June 30, 2026');
    }
  });

  it('tells both briefs that how long a system will be active asks for its years in service', () => {
    for (const brief of [INDUSTRY_BRIEF, TRADE_SEARCH_BRIEF]) {
      expect(brief).toContain(
        'how long a system or product will be active, last or be in use, answer with how many years it stays in service',
      );
    }
  });

  // a question for the customer on every answer reads as filler when the rep only asked how something works
  it('tells both briefs to close on a question for the customer only when the rep asks what to ask or how to sell', () => {
    for (const brief of [INDUSTRY_BRIEF, TRADE_SEARCH_BRIEF]) {
      expect(brief).toContain('unless the rep asks what to ask the customer or how to sell to them');
      expect(brief).not.toContain('finish each form with one question the rep could ask the customer');
      expect(brief).not.toContain('otherwise one.');
    }
  });

  // the reps sell in the united states and canada, and a search left to itself answers in the market of the page it found
  it('holds both briefs to the US with the Canadian equivalent unless a country is named', () => {
    for (const brief of [INDUSTRY_BRIEF, TRADE_SEARCH_BRIEF]) {
      expect(brief).toContain('The rep sells in the United States or Canada, and you do not know which.');
      expect(brief).toContain('the NEC, UL listings, NEMA ratings');
      expect(brief).toContain('where Canada differs give its equivalent beside it');
      expect(brief).toContain('Do not ask which country the job is in.');
      expect(brief).toContain('When the question names one country, answer for that country alone');
    }
  });
});

describe('the answer is prose, so the house rule on dashes has to reach it', () => {
  it('corrects a long dash the way every other generated string is corrected', () => {
    // the live model writes prose like "quality inspection<long dash>especially where variation"
    const em = String.fromCharCode(8212);
    expect(withoutLongDashes(`a${em}b`)).not.toContain(em);
    expect(withoutLongDashes(`a${em}b`)).toBe('a, b');
  });
});

describe('the spoken path answers it too, since a route added to one can fail to reach the other', () => {
  function voice(): RealtimeService {
    const data = new MockDataProvider();
    const cache = new CacheService();
    return new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
    );
  }

  it('offers the tool to the model', () => {
    const schema = buildRealtimeToolSchemas().find((t) => t.name === INDUSTRY_TOOL);
    expect(schema).toBeDefined();
    expect(schema?.parameters.required).toEqual(['subject']);
  });

  it('answers a trade question down the spoken path', async () => {
    const { result } = await voice().executeToolCall(
      scopeFromToken('dana'),
      { callId: randomUUID(), sessionId: 's', name: INDUSTRY_TOOL, arguments: { subject: 'what do tire plants worry about' } },
      randomUUID(),
    );
    expect(result.outcome).toBe('answered');
    expect(result.written).toContain(BASIS_HEADING);
  });

  it('hands the model no figures, since none of it traces to anything served', async () => {
    const { result } = await voice().executeToolCall(
      scopeFromToken('dana'),
      { callId: randomUUID(), sessionId: 's', name: INDUSTRY_TOOL, arguments: { subject: 'typical payback on lighting control' } },
      randomUUID(),
    );
    expect(result.figures).toEqual([]);
  });

  it('speaks a shorter form than it writes rather than reading the whole page out', async () => {
    const { result } = await voice().executeToolCall(
      scopeFromToken('dana'),
      { callId: randomUUID(), sessionId: 's', name: INDUSTRY_TOOL, arguments: { subject: 'what do tire plants worry about' } },
      randomUUID(),
    );
    expect(result.spoken).not.toBe(result.written);
    expect((result.spoken ?? '').length).toBeLessThan((result.written ?? '').length);
  });
});

// the spoken model says it found something on the web only when the answer has pages behind it
describe('the spoken model is told where a trade answer came from', () => {
  function searched(found: TradeSearchResult | null): RealtimeService {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const research = { look: async () => ({ findings: [], message: null }), explain: async () => found };
    return new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider(), research),
      new ValidationService(),
    );
  }

  const PROSE = `Payback runs two to four years. ([energy.gov](https://energy.gov/a))\n${TRADE_FORM_MARKER}\nA planning range is two to four years.`;
  const ask = (svc: RealtimeService) =>
    svc.executeToolCall(
      scope,
      { callId: randomUUID(), sessionId: 's', name: INDUSTRY_TOOL, arguments: { subject: 'typical payback on led high bays' } },
      randomUUID(),
    );

  it('marks an answer with pages behind it as web research', async () => {
    const { result } = await ask(searched({ text: PROSE, sources: [{ name: 'Department of Energy', url: 'https://energy.gov/a' }] }));
    expect(result.basis).toBe(WEB_RESEARCH_BASIS);
  });

  it('marks an answer as general knowledge when the search failed or cited nothing', async () => {
    expect((await ask(searched(null))).result.basis).toBe(INDUSTRY_BASIS);
    expect((await ask(searched({ text: PROSE, sources: [] }))).result.basis).toBe(INDUSTRY_BASIS);
  });

  it('leaves an answer from their own figures unmarked', async () => {
    const { result } = await searched(null).executeToolCall(
      scope,
      { callId: randomUUID(), sessionId: 's', name: 'GetRevenueSummary', arguments: { customerName: 'Williams Collective' } },
      randomUUID(),
    );
    expect(result.outcome).toBe('answered');
    expect(result.basis).toBeUndefined();
  });

  it('gives the spoken model the words for each', () => {
    const said = buildRealtimeInstructions('en');
    expect(said).toContain(`"basis" is "${WEB_RESEARCH_BASIS}"`);
    expect(said).toContain(`"basis" is "${INDUSTRY_BASIS}"`);
    expect(said).toContain("here's what I found on the web");
    expect(said).toContain('from what I know of the trade');
    expect(said).not.toContain('general rather than out of their own figures');
  });
});

describe('the two forms are kept apart rather than collapsed into one string', () => {
  it('speaks something shorter than it writes on the typed path too', async () => {
    const r = await trade().run(
      'i6',
      scope,
      'what common problems do tire manufacturers face that automation could help with',
      randomUUID(),
    );
    expect(r.answer?.spoken).not.toBe(r.answer?.written);
    expect((r.answer?.spoken ?? '').length).toBeLessThan((r.answer?.written ?? '').length);
  });

  it('never reads the badge out, since the marker belongs beside the answer and not inside it', async () => {
    const r = await pipeline().run('i7', scope, 'what is the typical payback on a lighting control system', randomUUID());
    expect(r.answer?.spoken).not.toContain(BASIS_HEADING);
    expect(r.answer?.written).toContain(BASIS_HEADING);
  });

  it('asks for both forms and says what each is for', () => {
    expect(INDUSTRY_BRIEF).toContain('Return strict JSON: { "spoken": string, "written": string }');
    expect(INDUSTRY_BRIEF).toContain('a rep who is driving');
  });

  it('asks for an abbreviation to be written the way it would be said, since a machine reads the spoken form out', () => {
    expect(INDUSTRY_BRIEF).toContain('write what an abbreviation, a unit or a slash would be said as');
  });
});
