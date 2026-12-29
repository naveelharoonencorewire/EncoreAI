import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the reply to "which customer?" is only the name, so the count, window and detail the rep asked for are read from the question it resumes

const ACCOUNT = 'Williams Collective';
const scope = scopeFromToken('dana');

class ReadsTheQuestion extends FakeLlmProvider {
  constructor(private readonly reading: Partial<Classification>) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text.trim() === ACCOUNT) return c;
    const named = req.text.includes(ACCOUNT) ? ACCOUNT : null;
    return {
      ...c,
      ...this.reading,
      requiresClarification: false,
      alsoAsked: [],
      entities: { ...c.entities, customerName: named },
    } as Classification;
  }
}

async function bothWays(reading: Partial<Classification>, asked: string, named: string) {
  const once = await pipeline({ llm: new ReadsTheQuestion(reading) }).run('once', scope, named, 'c1');
  const p = pipeline({ llm: new ReadsTheQuestion(reading) });
  const first = await p.run('twice', scope, asked, 'c1');
  const resumed = await p.run('twice', scope, ACCOUNT, 'c2');
  return { once, first, resumed };
}

describe('a question resumed by naming the account keeps its own words', () => {
  it('serves the count and the margin detail of a group question', async () => {
    const { once, first, resumed } = await bothWays(
      { intent: 'group_performance', groupView: 'size' },
      'What are their top 3 product groups, with their gross margin?',
      `What are the top 3 product groups for ${ACCOUNT}, with their gross margin?`,
    );
    expect(first.outcome).toBe('clarify');
    expect(resumed.outcome).toBe('answered');
    expect(resumed.tool).toBe('GetProductGroupPerformance');
    expect(once.answer?.written ?? '').toMatch(/margin/i);
    expect((once.answer?.written ?? '').match(/^- .+ - Sales \$/gm)?.length).toBe(3);
    expect(resumed.answer?.written).toBe(once.answer?.written);
  });

  it.each([
    [
      'pricing_risk',
      'Where are they priced below what similar customers pay?',
      `Where is ${ACCOUNT} priced below what similar customers pay?`,
    ],
    ['price_method', 'Which of their sales are not on an agreement?', `Which of ${ACCOUNT}'s sales are not on an agreement?`],
    [
      'returns_facts',
      'What have their returns been over the last 6 months?',
      `What have ${ACCOUNT}'s returns been over the last 6 months?`,
    ],
    ['trend_facts', 'How are their sales trending, just this year?', `How are ${ACCOUNT}'s sales trending, just this year?`],
  ])('answers %s as if it were asked in one go', async (intent, asked, named) => {
    const { once, first, resumed } = await bothWays({ intent } as Partial<Classification>, asked, named);
    expect(first.outcome).toBe('clarify');
    expect(resumed.intent).toBe(intent);
    expect(resumed.answer?.written).toBe(once.answer?.written);
  });
});
