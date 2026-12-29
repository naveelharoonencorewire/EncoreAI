import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { asksTopByProfit, listFollowUp, SPOKEN_PORTFOLIO_VIEWS } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { pipeline, router } from './support/pipeline';

// a ranking asked by gross profit is ranked by gross profit, since a sales list under that question answers another one

class BookTurn extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: 'largest',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { customerName: null, productName: null, period: null, region: null },
    } as Classification;
  }
}

const scope = scopeFromToken('dana');

async function ask(text: string) {
  const store = new ConversationStateStore();
  const p = pipeline({ llm: new BookTurn(), state: store });
  const session = `s${Math.random()}`;
  store.getOrCreate(session, scope).restoreTried = true;
  return p.run(session, scope, text, 'c1');
}

describe('top accounts by gross profit', () => {
  it('reads a ranking asked by gross profit, and not one asked by sales or for an opportunity', () => {
    for (const q of [
      'Show me my top five accounts by gross profit.',
      'top accounts by GP',
      'Which customers make me the most gross profit?',
      'Who are my most profitable customers?',
    ])
      expect(asksTopByProfit(q)).toBe(true);
    for (const q of ['Show me my top five accounts.', 'top accounts by sales', 'top accounts by gross profit opportunity'])
      expect(asksTopByProfit(q)).toBe(false);
  });

  it('ranks by gross profit and says so in the heading', async () => {
    const r = await ask('Show me my top five accounts by gross profit.');
    const written = r.answer?.written ?? '';
    expect(written).toContain('your largest accounts by gross profit in the last 12 months');
    expect(written).toContain('Gross profit in the last 12 months $110,221');
    expect(written).not.toContain('your largest accounts by sales');
  });

  it('keeps the sales ranking when gross profit is not asked', async () => {
    const r = await ask('Show me my top five accounts.');
    expect(r.answer?.written).toContain('your largest accounts by sales');
  });

  it('re-sorts a list just shown by gross profit', () => {
    expect(listFollowUp('Actually, sort them by gross profit instead.', 'largest')).toEqual({ kind: 'resort', view: 'largest_gp' });
    expect(listFollowUp('Sort them by sales instead.', 'largest_gp')).toEqual({ kind: 'resort', view: 'largest' });
  });

  it('is never offered to the spoken tool, which keeps its enum', () => {
    expect(SPOKEN_PORTFOLIO_VIEWS).not.toContain('largest_gp');
  });

  it('ranks by gross profit out loud when the words ask it, though the spoken tool can only say largest', async () => {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
      new NoResearchProvider(),
      new NoopResearchFindingsWriter(),
      new ConversationStateStore(),
    );
    const heard = 'Show me my top five accounts by gross profit.';
    svc.noteUtterance(scope, 'v1', 'user', heard);
    const { result } = await svc.executeToolCall(
      scope,
      { sessionId: 'v1', callId: 'c1', name: 'GetPortfolio', arguments: { view: 'largest', heard } },
      randomUUID(),
    );
    expect(result.written).toContain('your largest accounts by gross profit in the last 12 months');
    expect(result.spoken).toContain('gross profit');
    expect(result.written).not.toContain('your largest accounts by sales');
  });
});
