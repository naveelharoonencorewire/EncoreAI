import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksTheirDistributors, OTHER_DISTRIBUTORS_NOT_IN_DATA } from '@nudge/shared';
import type { Classification, IntentName, Whisper, WhisperCategory } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ClassificationService } from '../src/classification/classification.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// operational costs is the Operations goal and the year's sales per group is the group figures, whichever of the near tools the model picks

class Misroutes extends FakeLlmProvider {
  constructor(private readonly intent: IntentName) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: this.intent,
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      periodWindow: this.intent === 'period_sales' ? 'last_quarter' : undefined,
      byGroup: undefined,
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

const STATE = { sessionId: 's', tenantId: 't', userId: 'u', activeCustomer: null } as unknown as Parameters<
  ClassificationService['classify']
>[1];

async function routed(text: string, from: IntentName): Promise<Classification> {
  return (await new ClassificationService(new Misroutes(from)).classify(text, STATE)).classification;
}

describe('operational costs', () => {
  it.each([
    'provide me an overview of 10-8 Emergency vehicle operational costs',
    'what are their operating costs like',
    'give me an overview of Williams Collective operational expenses',
    'what are the operations costs on this account',
  ])('is the Operations whispers, not the briefing: %s', async (text) => {
    expect((await routed(text, 'customer_briefing')).intent).toBe('operations');
  });

  it('leaves a briefing that names no cost', async () => {
    expect((await routed('provide me an overview of Williams Collective', 'customer_briefing')).intent).toBe('customer_briefing');
  });

  it('leaves a profitability or revenue answer the model chose', async () => {
    expect((await routed('what are their operating costs against their margin', 'revenue_facts')).intent).toBe('revenue_facts');
  });
});

describe("the year's sales by each product group", () => {
  it.each<[string, IntentName]>([
    ['provide me annual sales broken down by each product group for 10-8 Emergency vehicle service', 'revenue_facts'],
    ['provide me annual sales broken down by each product group for 10-8 Emergency vehicle service', 'period_sales'],
    ['what are their sales by product group', 'revenue_facts'],
    ['show me revenue for each product line', 'revenue_facts'],
    ['their annual spend split by category', 'period_sales'],
  ])('is the group figures by size: %s (from %s)', async (text, from) => {
    const c = await routed(text, from);
    expect(c.intent).toBe('group_performance');
    expect(c.groupView).toBe('size');
    expect(c.periodWindow).toBeUndefined();
  });

  it.each<[string, IntentName]>([
    ['their sales last quarter by each product group', 'period_sales'],
    ['sales over the last six months by product group', 'period_sales'],
    ['how many product groups do they buy', 'revenue_facts'],
    ['which product groups are growing in sales', 'revenue_facts'],
    ['what are their annual sales', 'revenue_facts'],
    ['what are their margins by product group', 'revenue_facts'],
  ])('leaves a window, a count, a movement or no group split: %s', async (text, from) => {
    expect((await routed(text, from)).intent).toBe(from);
  });
});

describe('through the pipeline', () => {
  it('answers operational costs from the Operations whispers', async () => {
    const r = await pipeline({ classifierLlm: new Misroutes('customer_briefing') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me an overview of Williams Collective operational costs',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('operations');
    expect(r.tool).toBe('GetWhispersByCategory');
  });

  it("answers the year's sales by each group from the group figures", async () => {
    const r = await pipeline({ classifierLlm: new Misroutes('revenue_facts') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me annual sales broken down by each product group for Williams Collective',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('group_performance');
    expect(r.tool).toBe('GetProductGroupPerformance');
  });
});

// an account that holds no whispers in the category asked for, as half of one distributor's accounts hold no Operations whispers
class NoneIn extends MockDataProvider {
  constructor(private readonly missing: WhisperCategory) {
    super();
  }
  override async getWhispers(custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    return (await super.getWhispers(custId, categories)).filter((w) => w.category !== this.missing);
  }
}

describe('a category with nothing in it', () => {
  it("names the empty category, then serves only the briefing's rows on how they order", async () => {
    const r = await pipeline({ classifierLlm: new Misroutes('customer_briefing'), data: new NoneIn('Operations') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me an overview of Williams Collective operational costs',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerBriefing');
    const lead = "There are no operations whispers for Williams Collective, so here's what their briefing says about how they order.";
    expect(r.answer?.written).toContain(lead);
    expect(r.answer?.spoken.startsWith(lead)).toBe(true);
    expect(r.answer?.written).toContain('single item or low dollar orders');
    expect(r.answer?.written).not.toContain('Annual sales are $323,081');
    expect(r.answer?.written).not.toContain('cost whispers');
  });

  it('serves the category itself when it holds whispers, with no such line', async () => {
    const r = await pipeline({ classifierLlm: new Misroutes('operations') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'operations whispers for Williams Collective',
      'c1',
    );
    expect(r.tool).toBe('GetWhispersByCategory');
    expect(r.answer?.written).not.toContain('There are no');
  });
});

describe("the account's other distributors", () => {
  it.each([
    'provide me a list of 10-8 emergency vehicle service top distributors',
    'which distributors does Williams Collective use',
    'who are their other distributors',
    'Who else do they buy from?',
    'where else does Williams Collective buy',
    'who else supplies them',
    'are they buying from anyone else',
    'what other suppliers do they use',
  ])('is not held, then the Revenue whispers: %s', async (text) => {
    expect(asksTheirDistributors(text)).toBe(true);
    expect((await routed(text, 'customer_briefing')).intent).toBe('revenue');
  });

  it.each([
    'what does the distributor sell most of',
    'provide me a briefing for Williams Collective',
    'which manufacturers should I lead with',
    'who else buys lighting from us',
    'what else do they buy',
    'who are my top suppliers for lighting',
  ])('leaves a question about no other distributor: %s', async (text) => {
    expect(asksTheirDistributors(text)).toBe(false);
    expect((await routed(text, 'customer_briefing')).intent).toBe('customer_briefing');
  });

  it('leads the Revenue whispers with the line saying the data does not hold them', async () => {
    const r = await pipeline({ classifierLlm: new Misroutes('customer_briefing') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me a list of Williams Collective top distributors',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetWhispersByCategory');
    expect(r.answer?.written).toContain(OTHER_DISTRIBUTORS_NOT_IN_DATA);
    expect(r.answer?.spoken.startsWith(OTHER_DISTRIBUTORS_NOT_IN_DATA)).toBe(true);
  });

  it.each(['Who else do they buy from?', 'which distributors does Williams Collective use', 'what other suppliers do they use'])(
    'is not held when the router reads it as their revenue: %s',
    async (text) => {
      expect((await routed(text, 'revenue_facts')).intent).toBe('revenue');
    },
  );

  it('serves the line and the Revenue whispers, not the revenue summary, when routed as their revenue', async () => {
    const r = await pipeline({ classifierLlm: new Misroutes('revenue_facts') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'Who else do they buy from?',
      'c1',
    );
    expect(r.tool).toBe('GetWhispersByCategory');
    expect(r.answer?.written).toContain(OTHER_DISTRIBUTORS_NOT_IN_DATA);
  });

  it('serves the line when the router sends it to research on the account in play', async () => {
    const p = pipeline({ classifierLlm: new ResearchesThem() });
    await p.run('researched', scopeFromToken('dana'), 'Brief me on Williams Collective', 'c1');
    const r = await p.run('researched', scopeFromToken('dana'), 'Who else do they buy from?', 'c2');
    expect(r.tool).toBe('GetWhispersByCategory');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    expect(r.answer?.written).toContain(OTHER_DISTRIBUTORS_NOT_IN_DATA);
  });
});

// the model reads "who else do they buy from" as a search on the account, since its suppliers sound like something published
class ResearchesThem extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text !== 'Who else do they buy from?') return c;
    return {
      ...c,
      intent: 'research',
      informationSource: 'web',
      researchSubject: 'Williams Collective',
      recommendedTool: null,
      requiresClarification: false,
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: null },
    };
  }
}

describe('a gated feed', () => {
  it('keeps the plain line, since the category is withheld rather than empty', async () => {
    const r = await pipeline({ classifierLlm: new Misroutes('pricing') }).run(
      randomUUID(),
      scopeFromToken('priya'),
      'pricing whispers for Williams Collective',
      'c1',
    );
    expect(r.outcome).toBe('not_found');
    expect(r.answer?.written).toBe("I don't have anything on Williams Collective for that.");
  });
});
