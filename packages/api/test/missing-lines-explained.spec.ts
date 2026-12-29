import { describe, it, expect } from 'vitest';
import {
  asksForMissingLines,
  asksToRankAndExplain,
  asksToSeparateKinds,
  MISSING_LINES_BASIS,
  MISSING_LINES_NOTE,
  missingLinesFrom,
  splitBasis,
  TRADE_ASIDE_HEADING,
} from '@nudge/shared';
import type { IntentName, MissingLinePick } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { MissingLinesInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked which missing lines fit with the three kinds kept apart, the answer must not be one paragraph under a footer calling it all their figures

const ASK =
  "Using general electrical-distribution knowledge, which of Williams Collective's missing product lines could fit them, and why? Clearly separate account data, general knowledge, and your inferences.";

// the live classifier sends the same question to recommendation on some runs and to product groups with a trade half on others
class Routed extends FakeLlmProvider {
  constructor(
    private readonly intent: IntentName,
    private readonly trade = false,
  ) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: this.intent,
      entities: { ...c.entities, customerName: 'Williams Collective', productName: null },
      alsoAsked: this.trade ? [{ intent: 'industry_knowledge' }] : [],
    };
  }
}

describe('the three kinds are read from the words', () => {
  it('reads the long question and leaves a plain missing lines question alone', () => {
    expect(asksToSeparateKinds(ASK)).toBe(true);
    expect(asksToSeparateKinds('Which product lines do similar contractors buy that they buy nothing in?')).toBe(false);
  });

  it('reads a white-space question that asks for the top three explained', () => {
    // asked for the top three with the evidence for each, the answer must not be every gap group explained by nothing
    const asked =
      'For DYNALECTRIC COMPANY, what product categories are credible white-space opportunities based on what the account already buys? Rank the top three and explain the evidence for each without inventing competitor purchases.';
    expect(asksForMissingLines(asked)).toBe(true);
    expect(asksToRankAndExplain(asked)).toBe(true);
    expect(asksToRankAndExplain('rank my largest accounts year to date')).toBe(false);
    expect(asksToRankAndExplain('why are their sales down')).toBe(false);
  });

  it('answers that question in the three parts', async () => {
    const r = await pipeline({ llm: new Routed('product_groups') }).run(
      'rank-explain',
      scopeFromToken('priya'),
      'For Williams Collective, what are credible white-space opportunities? Rank the top three and explain the evidence for each.',
      'c1',
    );
    expect(r.answer?.written ?? '').toContain('### My inference: why each could fit them');
  });

  it('keeps only lines they buy nothing in, spelled as given', () => {
    const raw = {
      picks: [
        { group: 'lighting', general: 'g', fit: 'f' },
        { group: 'Plumbing Supplies', general: 'g', fit: 'f' },
        { group: 'Lighting', general: 'g2', fit: 'f2' },
        { group: 'Electronics', general: '', fit: 'f' },
      ],
    };
    expect(missingLinesFrom(raw, ['Lighting', 'Electronics'])).toEqual([{ group: 'Lighting', general: 'g', fit: 'f' }]);
  });
});

describe('the answer keeps account data, general knowledge and inference apart', () => {
  for (const [intent, trade] of [
    ['recommendation', false],
    ['product_groups', true],
  ] as const) {
    it(`answers in the three parts when routed to ${intent}${trade ? ' with a trade half' : ''}`, async () => {
      const r = await pipeline({ llm: new Routed(intent, trade) }).run(`explain-${intent}`, scopeFromToken('priya'), ASK, 'c1');
      const written = r.answer?.written ?? '';
      const { body, basis } = splitBasis(written);
      expect(body).toContain('### From your own account data');
      expect(body).toContain('### General knowledge');
      expect(body).toContain('### My inference: why each could fit them');
      expect(body).toContain(MISSING_LINES_NOTE);
      expect(basis).toBe(MISSING_LINES_BASIS);
      // the answer carries its own general knowledge, so the trade aside is not put beside it a second time
      expect(written).not.toContain(TRADE_ASIDE_HEADING);
      expect(r.tool).toBe('GetCustomerProductGroups');
    });
  }

  it('drops a line whose reason brings a figure of its own, and answers as before when none survives', async () => {
    class Inventing extends Routed {
      override async missingLines(input: MissingLinesInput): Promise<MissingLinePick[]> {
        return (await super.missingLines(input)).map((p) => ({ ...p, fit: `${p.fit} Worth $40,000 a year.` }));
      }
    }
    const r = await pipeline({ llm: new Inventing('recommendation') }).run('explain-figures', scopeFromToken('priya'), ASK, 'c1');
    expect(r.answer?.written).not.toContain('40,000');
    expect(r.answer?.written).not.toContain('### General knowledge');
  });
});
