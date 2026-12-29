import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';
import { GOLDEN } from './golden-cases';

function buildPipeline(): PipelineService {
  const data = new MockDataProvider();
  const llm = new FakeLlmProvider();
  const cache = new CacheService();
  return new PipelineService(
    new ClassificationService(llm),
    new EntityResolutionService(data, cache),
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    new ConversationStateStore(),
  );
}

async function main() {
  const pipeline = buildPipeline();
  let passed = 0;
  const failures: string[] = [];

  for (const gc of GOLDEN) {
    const scope = scopeFromToken(gc.as);
    const sessionId = `eval-${gc.id}`;
    for (const prior of gc.priorTurns ?? []) {
      await pipeline.run(sessionId, scope, prior, randomUUID());
    }
    const r = await pipeline.run(sessionId, scope, gc.text, randomUUID());
    const text = r.answer?.written ?? r.clarificationQuestion ?? '';
    const errs: string[] = [];

    if (r.outcome !== gc.expect.outcome) errs.push(`outcome ${r.outcome} != ${gc.expect.outcome}`);
    if (gc.expect.intent && r.intent !== gc.expect.intent) errs.push(`intent ${r.intent} != ${gc.expect.intent}`);
    if (gc.expect.tool && r.tool !== gc.expect.tool) errs.push(`tool ${r.tool} != ${gc.expect.tool}`);
    if (gc.expect.resolvedCustId !== undefined && r.resolvedCustId !== gc.expect.resolvedCustId)
      errs.push(`custId ${r.resolvedCustId} != ${gc.expect.resolvedCustId}`);
    if (gc.expect.mustInclude && !text.includes(gc.expect.mustInclude)) errs.push(`missing "${gc.expect.mustInclude}"`);
    if (gc.expect.mustNotInclude && text.includes(gc.expect.mustNotInclude)) errs.push(`leaked "${gc.expect.mustNotInclude}"`);

    if (errs.length === 0) {
      passed += 1;
      console.log(`  PASS  ${gc.id}  [${r.outcome}]`);
    } else {
      failures.push(`  FAIL  ${gc.id}: ${errs.join('; ')}`);
      console.log(`  FAIL  ${gc.id}: ${errs.join('; ')}`);
    }
  }

  console.log(`\n${passed}/${GOLDEN.length} golden cases passed.`);
  if (failures.length > 0) process.exit(1);
}

void main();
