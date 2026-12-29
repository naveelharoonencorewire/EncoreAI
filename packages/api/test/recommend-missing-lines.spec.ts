import { describe, it, expect } from 'vitest';
import { asksForMissingLines, GROUP_SALES_PERIOD, makerLines } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { router } from './support/pipeline';

// asked which missing lines fit a contractor, the answer must not lead with occupancy sensors the account already bought last year

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

describe('a question about missing lines', () => {
  it('is read from the words', () => {
    expect(asksForMissingLines("which of DYNALECTRIC's missing product lines could fit a commercial electrical contractor")).toBe(true);
    expect(asksForMissingLines('what do similar contractors buy that they are not buying from us')).toBe(true);
    expect(asksForMissingLines("what lines don't they buy that suit a hospital")).toBe(true);
    expect(asksForMissingLines('Which product lines do similar contractors buy that DYNALECTRIC buys nothing in?')).toBe(true);
  });

  it('is not read into an ordinary recommendation', () => {
    expect(asksForMissingLines('they do a lot of commercial office buildings, what should I take to them')).toBe(false);
    expect(asksForMissingLines('what should I lead with for a food plant')).toBe(false);
  });

  it('chooses from the groups the account buys nothing in, best potential first', async () => {
    const gaps = await router().gapGroupNames(williams, scope);
    expect(gaps[0]).toBe('Electronics');
    expect(gaps).not.toContain('Lighting');
  });

  it('has nothing to choose from for a rep without the Revenue feed', async () => {
    expect(await router().gapGroupNames(williams, { ...scope, allowedCategories: ['Pricing'] })).toEqual([]);
  });
});

describe('a line the account already buys', () => {
  it('carries what they spend on it, so the answer cannot call it missing', async () => {
    const bundle = await router().runRecommendation({
      customer: williams,
      scope,
      groupQuery: 'Lighting',
      application: 'commercial office buildings',
    });
    expect(bundle.line).toBe('Lighting');
    expect(bundle.lineBought).toBe('$90,000');
    expect(bundle.facts.map((f) => f.display)).toContain('Lighting: $90,000 sales over the last two years');
  });

  // the group figure is two years summed, so calling it the last year's sales adds the year before into it
  it('says the two years its figure covers', async () => {
    const bundle = await router().runRecommendation({ customer: williams, scope, groupQuery: 'Lighting', application: null });
    const said = bundle.facts.map((f) => f.display).filter((d) => d.includes('$90,000'));
    expect(said).toEqual([`Lighting: $90,000 ${GROUP_SALES_PERIOD}`]);
  });

  // asked about lighting control, the makers of the whole of an industrial Control group must not be named as though they sold lighting control
  it('says when the rep named less than the whole line, and not when they named the line', async () => {
    const narrower = await router().runRecommendation({ customer: williams, scope, groupQuery: 'emergency lighting', application: null });
    expect(narrower.line).toBe('Lighting');
    expect(narrower.narrowerThanLine).toBe('emergency lighting');
    const whole = await router().runRecommendation({ customer: williams, scope, groupQuery: 'lighting', application: null });
    expect(whole.narrowerThanLine).toBeNull();
    // written by the server, since told to say it the model softened it to which maker sells which part of the group
    const said = await new AnswerGenerationService(new FakeLlmProvider()).recommendation(
      narrower,
      'what should I lead with for emergency lighting',
    );
    const makers = (narrower.pool?.makers.length ?? 0) > 0 ? ' and makers' : '';
    expect(said.written).toContain(`so the Lighting figures${makers} here are for all of Lighting, not emergency lighting alone`);
    const noMakers = { ...narrower, pool: narrower.pool ? { ...narrower.pool, makers: [] } : narrower.pool };
    expect((await new AnswerGenerationService(new FakeLlmProvider()).recommendation(noMakers, 'emergency lighting')).written).not.toContain(
      'figures and makers',
    );
    expect(said.spoken).toContain('The Lighting figures cover more than emergency lighting.');
    expect(
      (await new AnswerGenerationService(new FakeLlmProvider()).recommendation(whole, 'what should I lead with')).written,
    ).not.toContain('not lighting alone');
  });

  // without this the model calls makers selling the line to other accounts on the book already in the account
  it('tells the model which makers the account buys nothing from', async () => {
    const base = await router().runRecommendation({ customer: williams, scope, groupQuery: 'Lighting', application: null });
    const maker = (manufacturer: string, sales: number) => ({ manufacturer, sales });
    const bundle = {
      ...base,
      line: 'Enclosures',
      pool: {
        group: 'Enclosures',
        source: 'book' as const,
        makers: [maker('Rittal', 7_233_167), maker('Eaton B-Line', 221_337), maker('nVent', 173_323)],
        asOf: base.asOf,
      },
      makersTheyBuy: [maker('ABB', 4_734_276), maker('Rittal', 66_413)],
    };
    const lines = makerLines(bundle as typeof base);
    expect(lines.find((l) => l.includes('buys NOTHING from'))).toMatch(/: Eaton B-Line, nVent\. /);
    expect(lines.find((l) => l.includes('buys something from'))).toMatch(/: Rittal\. /);
    expect(lines.at(-1)).toBe('Makers this account buys from, in any line: ABB, Rittal');
  });

  it('carries nothing for a line they do not buy', async () => {
    const bundle = await router().runRecommendation({ customer: williams, scope, groupQuery: 'Electronics', application: 'a data centre' });
    expect(bundle.line).toBe('Electronics');
    expect(bundle.lineBought).toBeNull();
  });
});
