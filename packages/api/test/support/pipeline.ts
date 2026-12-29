import { ClassificationService } from '../../src/classification/classification.service';
import { EntityResolutionService } from '../../src/resolution/entity-resolution.service';
import { SalesToolRouter } from '../../src/tools/sales-tools';
import { AnswerGenerationService } from '../../src/answer/answer-generation.service';
import { ValidationService } from '../../src/validation/validation.service';
import { ConversationStateStore } from '../../src/conversation/state.store';
import { PipelineService } from '../../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../../src/llm/fake-llm.provider';
import type { LlmProvider } from '../../src/llm/llm.provider';
import { MockDataProvider } from '../../src/data/mock-data.provider';
import type { NudgeDataProvider } from '../../src/data/data-provider';
import { CacheService } from '../../src/cache/cache.service';
import type { ResearchProvider } from '../../src/research/research.provider';
import type { ResearchFindingsWriter } from '../../src/research/research-findings.writer';
import type { InteractionLogWriter } from '../../src/common/interaction-log.writer';
import { tradeSearchOver } from './trade-search';

export interface PipelineOptions {
  llm?: LlmProvider;
  classifierLlm?: LlmProvider;
  answerLlm?: LlmProvider;
  data?: NudgeDataProvider;
  cache?: CacheService;
  state?: ConversationStateStore;
  validation?: ValidationService;
  research?: ResearchProvider;
  // the trade search behind answers, the fake model's own answer unless a spec passes NoResearchProvider for the unsearched path
  tradeSearch?: ResearchProvider;
  findings?: ResearchFindingsWriter;
  interactions?: InteractionLogWriter;
}

// the pipeline the way every spec wires it: one llm unless classifierLlm or answerLlm splits the two, one data and cache pair for resolving and the tools
export function pipeline(opts: PipelineOptions = {}): PipelineService {
  const llm = opts.llm ?? new FakeLlmProvider();
  const data = opts.data ?? new MockDataProvider();
  const cache = opts.cache ?? new CacheService();
  return new PipelineService(
    new ClassificationService(opts.classifierLlm ?? llm),
    new EntityResolutionService(data, cache),
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(opts.answerLlm ?? llm, opts.tradeSearch ?? tradeSearchOver(opts.answerLlm ?? llm)),
    opts.validation ?? new ValidationService(),
    opts.state ?? new ConversationStateStore(),
    opts.research,
    opts.findings,
    opts.interactions,
  );
}

export function router(data: NudgeDataProvider = new MockDataProvider(), cache: CacheService = new CacheService()): SalesToolRouter {
  return new SalesToolRouter(data, cache);
}
