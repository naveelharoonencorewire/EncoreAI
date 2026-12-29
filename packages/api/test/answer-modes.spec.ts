import { afterEach, describe, expect, it } from 'vitest';
import type { GeneratedAnswer, Whisper, WhisperCategory } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { GenerateInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { focusOn } from '../src/answer/focused-evidence';

// a feed question asked in words is answered from the few whispers that bear on it, with the rest of the page held for "more"

const TOPICS = ['freight', 'returns', 'lighting', 'small orders', 'drop ship', 'credit', 'lighting fixtures'];

class SevenWhispers extends MockDataProvider {
  override async getWhispers(_custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    return TOPICS.map((topic, i): Whisper => ({
      id: `w${i + 1}`,
      custId: 1,
      customerName: 'Williams Collective',
      category: categories[0] ?? 'Operations',
      channelId: 700 + i,
      channelDescription: 'Operations',
      text: `Line number ${i + 1} is about ${topic}.`,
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

// records what the writer was handed, and routes every question to the account's operations feed as the model would
class Recording extends FakeLlmProvider {
  given: GenerateInput[] = [];
  override async generate(input: GenerateInput): Promise<GeneratedAnswer> {
    this.given.push(input);
    return super.generate(input);
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (/\bmore\b/i.test(req.text)) return c;
    return { ...c, intent: 'operations', entities: { ...c.entities, customerName: 'Williams Collective' } };
  }
}

function build(): { pipeline: PipelineService; llm: Recording } {
  const data = new SevenWhispers();
  const cache = new CacheService();
  const llm = new Recording();
  const pipeline = new PipelineService(
    new ClassificationService(llm),
    new EntityResolutionService(data, cache),
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    new ConversationStateStore(),
  );
  return { pipeline, llm };
}

const ASKED = "What's going on with Williams Collective's lighting?";

describe('answer modes', () => {
  afterEach(() => {
    delete process.env.NUDGE_ANSWER_MODES;
  });

  it('give the writer the page and no question when switched off', async () => {
    process.env.NUDGE_ANSWER_MODES = 'off';
    const { pipeline, llm } = build();
    await pipeline.run('modes-off', scopeFromToken('dana'), ASKED, 'c1');
    expect(llm.given.at(-1)?.question).toBeUndefined();
    expect(llm.given.at(-1)?.bundle.whispers).toHaveLength(5);
  });

  it('hand the writer the question and the three whispers that bear on it, lighting first', async () => {
    process.env.NUDGE_ANSWER_MODES = 'on';
    const { pipeline, llm } = build();
    const r = await pipeline.run('modes-on', scopeFromToken('dana'), ASKED, 'c1');
    expect(r.outcome).toBe('answered');
    const given = llm.given.at(-1)!;
    expect(given.question).toBe(ASKED);
    expect(given.bundle.whispers.map((w) => w.id)).toEqual(['w3', 'w1', 'w2']);
    expect(r.answer?.written).toContain('There are 2 more on this for Williams Collective. Say more for them.');
    expect(r.answer?.written).not.toMatch(/\d+ to \d+ of \d+/);
  });

  it('read the held whispers on "more", then the next page', async () => {
    process.env.NUDGE_ANSWER_MODES = 'on';
    const { pipeline } = build();
    await pipeline.run('modes-more', scopeFromToken('dana'), ASKED, 'c1');
    const held = await pipeline.run('modes-more', scopeFromToken('dana'), 'more', 'c2');
    expect(held.answer?.written).toContain('number 4');
    expect(held.answer?.written).toContain('number 5');
    const next = await pipeline.run('modes-more', scopeFromToken('dana'), 'more', 'c3');
    expect(next.answer?.written).toContain('number 6');
  });

  it('rank by the question words and keep the page order for ties', () => {
    const page = {
      customer: { custId: 1, name: 'Williams Collective', customerType: null },
      category: 'Operations' as const,
      whispers: TOPICS.slice(0, 5).map(
        (topic, i) => ({ id: `w${i + 1}`, channelDescription: 'Operations', productCategory: null, text: topic }) as Whisper,
      ),
      asOf: '2026-08-01',
      partial: false,
    };
    const { shown, held } = focusOn(page, 'how are their small orders and drop ship looking');
    expect(shown.whispers.map((w) => w.id)).toEqual(['w4', 'w5', 'w1']);
    expect(held.map((w) => w.id)).toEqual(['w2', 'w3']);
  });
});
