import { describe, it, expect } from 'vitest';
import { TRADE_ASIDE_HEADING } from '@nudge/shared';
import type { IndustryDraft } from '@nudge/shared';
import type { StandaloneInput } from '../src/llm/llm.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { buildModelGaps } from '../src/data/pricing-risk-facts';
import { pipeline } from './support/pipeline';

const COPPER = "What's the price of copper right now?";
const AFFECT = 'How might that affect what they pay for wire?';

// the live classifier reads the copper question as the trade and the next one as the pricing report on the account in play, naming no trade half
class CopperThenWire extends FakeLlmProvider {
  readonly traded: string[] = [];
  readonly rewritten: StandaloneInput[] = [];
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (/copper/i.test(req.text))
      return { ...c, intent: 'industry_knowledge', requiresClarification: false, entities: { ...c.entities, customerName: null } };
    if (/pay for wire/i.test(req.text))
      return {
        ...c,
        intent: 'pricing_risk',
        requiresClarification: false,
        alsoAsked: [],
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    return c;
  }
  async standalone(input: StandaloneInput): Promise<string> {
    this.rewritten.push(input);
    return /\bthat\b/i.test(input.question) ? 'How might the current price of copper affect what they pay for wire?' : input.question;
  }
  override async industry(question: string): Promise<IndustryDraft> {
    this.traded.push(question);
    return super.industry(question);
  }
}

async function turns(...asked: string[]) {
  const llm = new CopperThenWire();
  const p = pipeline({ llm });
  const s = scopeFromToken('dana');
  let r = await p.run('copper', s, 'Brief me on Williams Collective', 'c0');
  for (const [i, text] of asked.entries()) r = await p.run('copper', s, text, `c${i + 1}`);
  return { r, llm };
}

describe('a figures question pointing back at the trade answer before it', () => {
  it('answers the trade beside the figures with what "that" was', async () => {
    const { r, llm } = await turns(COPPER, AFFECT);
    expect(r.intent).toBe('pricing_risk');
    expect(r.answer?.written).toContain(TRADE_ASIDE_HEADING);
    expect(llm.traded).toHaveLength(2);
    expect(llm.traded[1]).toContain('copper');
  });

  it('rewrites against the trade question alone and never tells the trade the account', async () => {
    const { llm } = await turns(COPPER, AFFECT);
    const last = llm.rewritten[llm.rewritten.length - 1];
    expect(last.earlier).toEqual([COPPER]);
    expect(llm.traded[1]).not.toContain('Williams');
  });

  it('keeps the figures that were served', async () => {
    const { r } = await turns(COPPER, AFFECT);
    expect((r.answer?.factualClaims ?? []).length).toBeGreaterThan(0);
  });

  it('carries nothing when the turn before was not a trade answer', async () => {
    const { r, llm } = await turns(AFFECT);
    expect(r.answer?.written ?? '').not.toContain(TRADE_ASIDE_HEADING);
    expect(llm.traded).toEqual([]);
  });

  it('carries nothing when the words do not point back', async () => {
    const { r, llm } = await turns(COPPER, 'What do they pay for wire?');
    expect(r.answer?.written ?? '').not.toContain(TRADE_ASIDE_HEADING);
    expect(llm.traded).toHaveLength(1);
  });

  it('carries the trade one turn only', async () => {
    const { r, llm } = await turns(COPPER, 'How is Williams Collective doing?', AFFECT);
    expect(r.answer?.written ?? '').not.toContain(TRADE_ASIDE_HEADING);
    expect(llm.traded).toHaveLength(1);
  });
});

describe('the pricing report names the basis of what is left on the table', () => {
  it('says the shortfall is against their model price, since their peer whisper gives a second figure for the same group', () => {
    const [group] = buildModelGaps([{ name: 'WIRE', sales: 47_377_084, currentProfit: 4_116_585, modelProfit: 13_739_344 }]);
    const shortfall = group.facts.find((f) => f.key === 'gap_shortfall');
    expect(shortfall?.label).toBe('Gross profit short of their model price');
  });
});
