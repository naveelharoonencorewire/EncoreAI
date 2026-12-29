import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CustomerRef, Whisper, WhisperCategory } from '@nudge/shared';
import { feedPageLine } from '@nudge/shared';
import { FEED_TOP_N, SalesToolRouter } from '../src/tools/sales-tools';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { pipeline } from './support/pipeline';

const acme: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

// one account can carry hundreds of operations whispers, so the feed is served a page at a time
const HELD = 12;

class ManyWhispers extends MockDataProvider {
  override async getWhispers(_custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    return Array.from({ length: HELD }, (_, i): Whisper => ({
      id: `w${i + 1}`,
      custId: 1,
      customerName: acme.name,
      category: categories[0] ?? 'Operations',
      channelId: 700 + i,
      channelDescription: 'Operations',
      text: `Line number ${i + 1} of what this account holds.`,
      productCategory: null,
      opportunityGap: null,
      realisticOpportunity: null,
      revenueImpact: null,
      grossProfitImpact: null,
      rank: null,
      shortText: null,
      spokenText: null,
      evidence: { asOf: '2026-08-01', source: 'NudgeWhispers' },
    }));
  }
}

function router(): SalesToolRouter {
  return new SalesToolRouter(new ManyWhispers(), new CacheService());
}

async function page(startAt?: number) {
  return router().run({
    tool: 'GetWhispersByCategory',
    customer: acme,
    category: 'Operations',
    scope: scopeFromToken('dana'),
    startAt,
  });
}

describe('a category feed is a page, not everything the account holds', () => {
  it('serves the first few and says how many there are', async () => {
    const b = await page();
    expect(b.whispers).toHaveLength(FEED_TOP_N);
    expect(b.total).toBe(HELD);
    expect(b.startAt).toBe(1);
    expect(b.nextStartAt).toBe(FEED_TOP_N + 1);
  });

  it('reads on from where the last page stopped rather than repeating it', async () => {
    const first = await page();
    const second = await page(first.nextStartAt ?? 1);
    expect(second.startAt).toBe(6);
    expect(second.whispers[0].text).toContain('number 6');
    expect(first.whispers.some((w) => w.text === second.whispers[0].text)).toBe(false);
  });

  it('stops offering once the feed runs out', async () => {
    const last = await page(11);
    expect(last.whispers).toHaveLength(2);
    expect(last.nextStartAt).toBeNull();
  });

  it('clamps a position past the end rather than serving nothing', async () => {
    const beyond = await page(500);
    expect(beyond.whispers.length).toBeGreaterThan(0);
    expect(beyond.nextStartAt).toBeNull();
  });

  it('takes a position it was never given as the start', async () => {
    expect((await page(0)).startAt).toBe(1);
    expect((await page(-4)).startAt).toBe(1);
  });
});

describe('a briefing is a ranked top few and is not paged', () => {
  it('leaves the briefing alone', async () => {
    const b = await router().run({
      tool: 'GetCustomerBriefing',
      customer: acme,
      category: null,
      scope: scopeFromToken('dana'),
    });
    expect(b.nextStartAt).toBeNull();
  });
});

describe('the rep is told the list was cut', () => {
  const answers = new AnswerGenerationService(new FakeLlmProvider());

  // the count reads as noise beside a list, so it is held for the spoken model and kept off the screen, as on the whole-book lists
  it('keeps how many of how many off the screen and holds it as a claim', async () => {
    const b = await page();
    const answer = answers.template(b);
    expect(answer.written).not.toContain(feedPageLine(1, FEED_TOP_N, HELD, true));
    expect(answer.written).not.toMatch(/Showing \d/);
    expect(answer.factualClaims).toContain(feedPageLine(1, FEED_TOP_N, HELD, true));
  });

  it('offers the rest out loud without naming a number', async () => {
    const b = await page();
    const answer = answers.template(b);
    // every number a rep hears has to trace to a served figure, and a count of lines is not one
    expect(answer.spoken).toContain('Say more');
    expect(answer.spoken).not.toContain(String(HELD));
  });

  it('does not fail validation on the counts it just wrote', async () => {
    const b = await page();
    const answer = answers.template(b);
    expect(new ValidationService().validate(answer, b).violations).toEqual([]);
  });

  it('offers nothing further once the feed is finished, but still says where it got to', async () => {
    const b = await page(11);
    expect(answers.template(b).written).not.toContain('Say more');
  });
});

describe('voice is told it holds a page and how to read on', () => {
  function voice(): RealtimeService {
    const data = new ManyWhispers();
    const cache = new CacheService();
    return new RealtimeService(
      new EntityResolutionService(data, cache),
      new SalesToolRouter(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
    );
  }

  const call = (startAt?: string): RealtimeToolCallRequest => ({
    callId: randomUUID(),
    sessionId: 's1',
    name: 'GetWhispersByCategory',
    arguments: { customerName: acme.name, category: 'Operations', ...(startAt ? { startAt } : {}) },
  });

  it('declares the page rather than handing over the lot', async () => {
    const { result } = await voice().executeToolCall(scopeFromToken('dana'), call(), randomUUID());
    expect(result.partial).toBeTruthy();
    expect(result.partial).toContain(String(HELD));
    expect(result.partial).toContain('startAt set to 6');
    expect(result.figures.length).toBeLessThanOrEqual(FEED_TOP_N + 2);
  });

  it('reads on when the model sends the position back', async () => {
    const { result } = await voice().executeToolCall(scopeFromToken('dana'), call('6'), randomUUID());
    expect(result.written).toContain('number 6');
    expect(result.written).not.toContain('number 1 of');
  });

  it('offers the position on the tool the model can actually reach', () => {
    const schema = buildRealtimeToolSchemas().find((t) => t.name === 'GetWhispersByCategory');
    expect(schema?.parameters.properties.startAt).toBeDefined();
  });
});

describe('asking for the rest reads on rather than stopping at the first few', () => {
  beforeEach(() => {
    process.env.NUDGE_ANSWER_MODES = 'off';
  });
  afterEach(() => {
    delete process.env.NUDGE_ANSWER_MODES;
  });

  it('reads the held few, then on to the end, when the question was answered from the few that bear on it', async () => {
    process.env.NUDGE_ANSWER_MODES = 'on';
    const p = pipeline({ data: new ManyWhispers() });
    const scope = scopeFromToken('dana');
    const first = await p.run('s-modes', scope, 'any operations issues with Williams Collective?', randomUUID());
    expect(first.answer?.written).toMatch(/There(?: are \d+|'s one) more on this/);
    const said: string[] = [];
    for (let n = 0; n < 4; n++) said.push((await p.run('s-modes', scope, 'more', randomUUID())).answer?.written ?? '');
    const all = said.join('\n');
    for (const k of [6, 11, 12]) expect(all, `number ${k}`).toContain(`number ${k} of`);
    expect(said.findIndex((s) => s.includes('number 12 of'))).toBeGreaterThanOrEqual(0);
    expect(said[said.findIndex((s) => s.includes('number 12 of'))]).not.toContain('Say more');
  });

  it('fetches the next page when the rep says more', async () => {
    const p = pipeline({ data: new ManyWhispers() });
    const scope = scopeFromToken('dana');
    const first = await p.run('s-page', scope, 'what are the operations whispers for Williams Collective', randomUUID());
    expect(first.answer?.written).toContain('number 1');

    const next = await p.run('s-page', scope, 'more', randomUUID());
    expect(next.outcome).toBe('answered');
    // the fault this exists to stop is an offer of the rest that reads the same few back again
    expect(next.answer?.written).toContain('number 6');
    expect(next.answer?.written).not.toContain('number 1 of');
  });

  it('stops offering once the feed is finished', async () => {
    const p = pipeline({ data: new ManyWhispers() });
    const scope = scopeFromToken('dana');
    await p.run('s-end', scope, 'what are the operations whispers for Williams Collective', randomUUID());
    await p.run('s-end', scope, 'more', randomUUID());
    const last = await p.run('s-end', scope, 'more', randomUUID());
    expect(last.answer?.written).toContain('number 11');
    expect(last.answer?.written).not.toContain('Say more');
  });
});

describe('the counts a page line names are served as figures', () => {
  const answers = new AnswerGenerationService(new FakeLlmProvider());

  it('hands the model every number in the line it is shown', async () => {
    // a model saying "five of thirty five" is called invented by the grounding alarm unless the counts are served as well as written
    const b = await page();
    const claims = answers.template(b).factualClaims.join(' | ');
    for (const n of [String(FEED_TOP_N), String(HELD)]) expect(claims, n).toContain(n);
  });

  it('names the range so a continuation can say where it got to', async () => {
    const second = await page(6);
    const claims = answers.template(second).factualClaims.join(' | ');
    expect(claims).toContain('6 to 10 of 12');
  });

  it('holds how many of how many on the last page, with no offer', async () => {
    const last = await page(11);
    const a = answers.template(last);
    expect(a.factualClaims).toContain('Showing 11 to 12 of 12.');
    expect(a.written).not.toContain('Showing');
    expect(a.spoken).not.toContain('Say more');
  });
});
