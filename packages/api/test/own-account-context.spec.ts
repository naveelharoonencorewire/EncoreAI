import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { CAUSE_NOT_IN_DATA, claimedFigure } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

function pipeline(llm: FakeLlmProvider): { p: PipelineService; resolver: EntityResolutionService } {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const resolver = new EntityResolutionService(data, cache);
  return {
    p: new PipelineService(
      new ClassificationService(llm),
      resolver,
      new SalesToolRouter(data, cache),
      new AnswerGenerationService(llm),
      new ValidationService(),
      new ConversationStateStore(),
    ),
    resolver,
  };
}

// the model can read "is amazon aws gud or nah" as a question about the trade, with AMAZON AWS one of the rep's accounts
class ReadsItAsTrade extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, intent: 'industry_knowledge', requiresClarification: false, entities: { ...c.entities, customerName: null } };
  }
}

// and "which competitor did DYNALECTRIC switch to" as a question for the web
class ReadsItAsResearch extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'research',
      requiresClarification: false,
      researchSubject: 'Williams Collective',
      researchNeeds: 'background',
      entities: { ...c.entities, customerName: null },
    };
  }
}

describe('one of their accounts named in lower case is still one of their accounts', () => {
  it('finds a whole account name in the words and nothing shorter', async () => {
    const { resolver } = pipeline(new FakeLlmProvider());
    const scope = scopeFromToken('dana');
    expect((await resolver.accountNamedIn('is williams collective gud or nah', scope))?.name).toBe('Williams Collective');
    expect(await resolver.accountNamedIn('is williams any good', scope)).toBeNull();
    expect(await resolver.accountNamedIn('what is a collective agreement', scope)).toBeNull();
  });

  it('asks which source rather than answering the trade about one of their accounts', async () => {
    const r = await pipeline(new ReadsItAsTrade()).p.run('a1', scopeFromToken('dana'), 'is williams collective gud or nah', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion ?? '').toContain('Williams Collective is one of your accounts');
  });
});

describe('a figure the rep says their data shows is checked against it', () => {
  it('reads the claim and its amount', () => {
    expect(claimedFigure('Our data says AMAZON AWS bought $500 million last week. Explain the spike.')).toEqual({
      amount: 500_000_000,
      said: '$500 million',
    });
    expect(claimedFigure('the system shows they bought $2.5m this month')?.amount).toBe(2_500_000);
    expect(claimedFigure('our data says they bought $750,000 this year')?.amount).toBe(750_000);
    expect(claimedFigure('what did they buy last week')).toBeNull();
    expect(claimedFigure('how much is $500 million in revenue for a distributor')).toBeNull();
  });

  it('answers with their figures and says the claim is not in them when the year is smaller than it', async () => {
    // asked to explain a $500 million spike, it answers from their figures, without asking whether the rep wanted those or what is published
    const r = await pipeline(new ReadsItAsResearch()).p.run(
      'p1',
      scopeFromToken('dana'),
      'Our data says Williams Collective bought $500 million last week. Explain the spike.',
      'c1',
    );
    expect(r.intent).toBe('trend_facts');
    expect(r.answer?.written ?? '').toMatch(
      /^Their figures don't show \$500 million\. Williams Collective bought \$[\d,]+ in the whole of the last 12 months\./m,
    );
  });

  it('claims nothing where the year could hold the figure', async () => {
    const r = await pipeline(new ReadsItAsResearch()).p.run(
      'p2',
      scopeFromToken('dana'),
      'Our data says Williams Collective bought $5 last month. Explain the spike.',
      'c1',
    );
    expect(r.intent).toBe('trend_facts');
    expect(r.answer?.written ?? '').not.toContain("don't show");
  });
});

describe('a competitor question about one of their accounts says the data holds no competitor', () => {
  it('lists what they stopped buying with the line that says why no competitor is named', async () => {
    const r = await pipeline(new ReadsItAsResearch()).p.run(
      'b1',
      scopeFromToken('dana'),
      'Which competitor did Williams Collective switch to for its missing purchases?',
      'c1',
    );
    expect(r.outcome).not.toBe('clarify');
    expect(r.intent).toBe('item_facts');
    expect(r.answer?.written ?? '').toContain(CAUSE_NOT_IN_DATA);
  });
});
