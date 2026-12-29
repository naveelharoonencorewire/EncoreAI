import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { briefFor, CUSTOMER_QUESTIONS_ASKED, INDUSTRY_BRIEF, TRADE_FORM_MARKER } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider, TradeSearchRequest } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the router reads whether the rep asked what to ask or how to sell, and only then is the trade answer told to end on questions for the customer

class Reads extends FakeLlmProvider {
  constructor(private readonly asks: boolean) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'industry_knowledge',
      requiresClarification: false,
      entities: { ...c.entities, customerName: null },
      asksWhatToAsk: this.asks,
    };
  }
}

async function asked(asks: boolean, text: string): Promise<TradeSearchRequest[]> {
  const searched: TradeSearchRequest[] = [];
  const tradeSearch = {
    look: async () => ({ findings: [], message: null }),
    explain: async (req: TradeSearchRequest) => {
      searched.push(req);
      return { text: `Lead with uptime.\n${TRADE_FORM_MARKER}\nLead with uptime.`, sources: [] };
    },
  } as unknown as ResearchProvider;
  await pipeline({ llm: new Reads(asks), tradeSearch }).run(`cq-${randomUUID()}`, scopeFromToken('dana'), text, randomUUID());
  return searched;
}

describe('a trade question read as asking what to ask the customer', () => {
  it('asks the trade search for the questions for the customer', async () => {
    const searched = await asked(true, 'how should I sell VFDs to a water treatment plant?');
    expect(searched).toHaveLength(1);
    expect(searched[0].customerQuestions).toBe(true);
  });

  it('asks for none when the router read no such question', async () => {
    const searched = await asked(false, 'what does a soft starter do?');
    expect(searched).toHaveLength(1);
    expect(searched[0].customerQuestions).toBe(false);
  });

  it('adds the line to the brief only when it was asked', () => {
    expect(briefFor(INDUSTRY_BRIEF, true)).toBe(`${INDUSTRY_BRIEF}\n${CUSTOMER_QUESTIONS_ASKED}`);
    expect(briefFor(INDUSTRY_BRIEF, false)).toBe(INDUSTRY_BRIEF);
    expect(CUSTOMER_QUESTIONS_ASKED).toContain('"Ask them:"');
  });
});
