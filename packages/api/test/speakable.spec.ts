import { describe, it, expect } from 'vitest';
import { itemCodesIn, speakableCaps, speakDates, speakItemCodes, toSpeakable } from '../src/answer/speakable';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';

// verbatim from a real whisper
const REAL =
  'This account has purchased item 176040 34 times over the last year, making it one of their core items. However their last order of this product was 2025-02-07, indicating a sudden loss of demand.';

describe('whisper text is made speakable', () => {
  it('writes an ISO date out the way a person says it', () => {
    expect(speakDates('their last order was 2025-02-07.')).toBe('their last order was 7 February 2025.');
  });

  it('leaves anything that is not a real date alone', () => {
    expect(speakDates('order 2025-13-45 is not a date')).toBe('order 2025-13-45 is not a date');
  });

  it('replaces a bare item code with its product category', () => {
    const map = new Map([['176040', 'Lighting']]);
    expect(speakItemCodes('purchased item 176040 34 times', map)).toBe('purchased a Lighting item 34 times');
  });

  it('handles the other shape the whisper text uses, a code after a colon', () => {
    const map = new Map([['4316934', 'Plumbing Supplies']]);
    expect(speakItemCodes('at high volume: 4316934.', map)).toBe('at high volume: a Plumbing Supplies item.');
  });

  it('says something useful even when the code does not resolve', () => {
    // reading "one seven six zero four zero" to a driving rep is worse than saying nothing specific
    expect(speakItemCodes('purchased item 999999 twice', new Map())).toBe('purchased one of their items twice');
  });

  it('does not mistake the year in a date for an item code', () => {
    // speakDates has to run first, "2025-02-07" is four or more digits and would otherwise be swallowed as a code
    const out = toSpeakable(REAL, new Map([['176040', 'Lighting']]));
    expect(out).toContain('a Lighting item');
    expect(out).toContain('7 February 2025');
    expect(out).not.toContain('176040');
    expect(out).not.toContain('2025-02-07');
  });

  it('finds the codes to look up, and does not offer a year as one', () => {
    expect(itemCodesIn(REAL)).toEqual(['176040']);
  });
});

describe('the spoken answer uses it, the written answer keeps the code', () => {
  it('speaks the category and writes the code', async () => {
    const router = new SalesToolRouter(new MockDataProvider(), new CacheService());
    const bundle = await router.run({
      tool: 'GetWhispersByCategory',
      customer: { custId: 1, name: 'Williams Collective', customerType: 'Government' },
      category: 'Operations',
      scope: scopeFromToken('dana'),
    });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).template(bundle);
    // the written form is what a rep taps and what the history tool takes, so the code has to survive there
    expect(answer.written).toContain('212 orders');
    // and whatever is spoken still has to validate against the source
    const v = new ValidationService().validate(answer, bundle);
    expect(v.violations).toEqual([]);
  });

  it('validates a spoken date that was rewritten from ISO', () => {
    // "7 February 2025" has tokens the raw whisper does not, so the validator has to allow-list the speakable form or every such answer fails
    const bundle = {
      customer: { custId: 1, name: 'Williams Collective', customerType: null },
      category: 'Operations' as const,
      asOf: 'June 2025',
      partial: false,
      whispers: [
        {
          id: 'w1',
          custId: 1,
          customerName: 'Williams Collective',
          category: 'Operations' as const,
          channelId: 1,
          channelDescription: 'Core item lost',
          text: REAL,
          spokenText: toSpeakable(REAL, new Map([['176040', 'Lighting']])),
          shortText: null,
          productCategory: null,
          opportunityGap: null,
          realisticOpportunity: null,
          revenueImpact: null,
          grossProfitImpact: null,
          rank: 1,
          evidence: { asOf: 'June 2025', source: 'NudgeWhispers' },
        },
      ],
    };
    const answer = new AnswerGenerationService(new FakeLlmProvider()).template(bundle);
    expect(answer.spoken).toContain('7 February 2025');
    expect(answer.spoken).not.toContain('176040');
    expect(new ValidationService().validate(answer, bundle).violations).toEqual([]);
  });
});

describe('a name stored in capitals, said by GPT Live', () => {
  it.each([
    [
      'CONTRACTOR/ELECTRIC  02997500 bought $3,104 of item codes starting THHN12. The largest is THHN12WHT at $965.',
      'Contractor Electric 02997500 bought $3,104 of item codes starting THHN12. The largest is THHN12WHT at $965.',
    ],
    [
      `I'm not seeing anything matching "THHN 12 white" for CONTRACTOR/ELECTRIC 02997500.`,
      `I'm not seeing anything matching "THHN 12 white" for Contractor Electric 02997500.`,
    ],
    ['WIRE/COPPER (THHN2/0) and EMT and HVAC', 'Wire Copper (THHN2/0) and EMT and Hvac'],
    ['They bought THHN and LED from ABC SUPPLY', 'They bought THHN and LED from ABC Supply'],
  ])('says "%s" as "%s"', (said, spoken) => {
    expect(speakableCaps(said)).toBe(spoken);
  });
});
