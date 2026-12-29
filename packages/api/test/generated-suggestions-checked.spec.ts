import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { withoutFigures } from '@nudge/shared';
import type { Classification, GeneratedAnswer, ProductTypePick } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ProductTypesInput } from '../src/llm/llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a model written suggestion is added after the figures are served, so a digit in it is a figure no tool served unless it is part of a name

const scope = scopeFromToken('dana');

class Reads extends FakeLlmProvider {
  constructor(
    private readonly as: Partial<Classification>,
    private readonly customerName: string | null = null,
  ) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const entities = this.customerName ? { ...c.entities, customerName: this.customerName } : c.entities;
    return { ...c, ...this.as, entities } as Classification;
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a digit in a name licenses only that name', () => {
  it('drops a loose figure that shares a digit with a group name', () => {
    expect(withoutFigures(['Why did sales fall by $2?', 'Could it grow 2%?'], ['2 Pole Breakers'])).toEqual([]);
  });

  it('drops a figure beside a customer whose name holds the same digit', () => {
    expect(withoutFigures(['Ask why 1TRAQ cut $1 off each order'], ['1TRAQ'])).toEqual([]);
  });

  it('keeps the name itself, whole or by its digit word', () => {
    expect(
      withoutFigures(
        ['Ask about 2 Pole breakers', 'Ask whether the 3-Phase line is still needed', 'Ask 1TRAQ about lead times'],
        ['2 Pole Breakers', '3-Phase Power', '1TRAQ'],
      ),
    ).toEqual(['Ask about 2 Pole breakers', 'Ask whether the 3-Phase line is still needed', 'Ask 1TRAQ about lead times']);
  });

  it('still drops a count the name does not hold', () => {
    expect(withoutFigures(['Ask whether they need 3 more lines'], ['3-Phase Power'])).toEqual([]);
  });

  it('holds for the product types raised after research', async () => {
    class Picks extends FakeLlmProvider {
      override async productTypes(_: ProductTypesInput): Promise<ProductTypePick[]> {
        return [
          { group: '2 Pole Breakers', why: 'their spend could grow 2% here' },
          { group: 'Wire', why: 'they already buy 2 Pole Breakers' },
        ];
      }
    }
    const picks = await new AnswerGenerationService(new Picks()).productTypes({
      customer: 'Williams Collective',
      question: 'what product types should I raise',
      findings: [],
      bought: ['2 Pole Breakers'],
      gaps: ['Wire'],
    });
    expect(picks.map((p) => p.group)).toEqual(['Wire']);
  });
});

describe('a scorecard serves no action its own check rejected', () => {
  it('serves the card without the action, written and spoken', async () => {
    vi.spyOn(AnswerGenerationService.prototype, 'withAction').mockImplementation(async (a: GeneratedAnswer) => ({
      ...a,
      written: `${a.written}\n\n**One action:** Set their price at $2.`,
      spoken: `${a.spoken} One thing to do: Set their price at $2.`,
    }));
    const r = await pipeline({ llm: new Reads({ intent: 'revenue_facts', focus: 'orders' }) }).run(
      randomUUID(),
      scope,
      'For Williams Collective, compare current versus prior 12-month sales, margin trend, order frequency, average order value, and recommend a specific next action.',
      'c1',
    );
    expect(r.tool).toBe('GetAccountScorecard');
    expect(r.answer?.written ?? '').toContain('## Williams Collective, the last 12 months against the 12 months before');
    expect(r.answer?.written ?? '').not.toContain('$2.');
    expect(r.answer?.spoken ?? '').not.toContain('$2');
    expect(r.spans.find((s) => s.stage === 'validate')?.status).toBe('fallback');
  });
});

describe('a group answer is checked after its question is added', () => {
  it('drops a question the check rejects and keeps the groups', async () => {
    vi.spyOn(AnswerGenerationService.prototype, 'withQuestion').mockImplementation(async (a: GeneratedAnswer) => ({
      ...a,
      written: `${a.written}\n\n**A question to ask:** Why did sales fall by $2?`,
      spoken: `${a.spoken} A question to ask them: Why did sales fall by $2?`,
    }));
    const r = await pipeline({
      llm: new Reads(
        {
          intent: 'group_performance',
          groupView: 'decline',
          requiresClarification: false,
          missingRequiredFields: [],
        },
        'Williams Collective',
      ),
    }).run(
      randomUUID(),
      scope,
      'For Williams Collective, identify the product group with the largest year-over-year sales decline and one question I should ask the customer.',
      'c1',
    );
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.answer?.written ?? '').not.toContain('**A question to ask:**');
    expect(r.answer?.spoken ?? '').not.toContain('$2');
    expect(r.answer?.written ?? '').toContain('Change on last year in percent');
  });
});
