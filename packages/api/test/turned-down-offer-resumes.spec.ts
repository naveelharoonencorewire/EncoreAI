import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PermissionScope } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a reply turning down the accounts offered and naming another still answers the question that was held for it

const RENAMED: Record<number, Pick<CustomerRecord, 'name' | 'customerType'>> = {
  1: { name: 'R T K INC', customerType: 'CONTRACTOR' },
  165: { name: 'PDQ INCORPORATED', customerType: 'CONTRACTOR' },
  184: { name: 'COMAX INCORPORATED', customerType: 'INDUSTRIAL' },
};

class Initialisms extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) => (RENAMED[c.custId] ? { ...c, ...RENAMED[c.custId], aliases: [] } : c));
  }
}

const HELD = 'What were the sales for RTKA Incorporated over the last year?';
const REPLY = "None of those. I'm looking for RTK Incorporated. They're a contractor.";
const NEW_QUESTION = 'None of those. Which items does RTK Incorporated buy most?';

// the live classifier reads the reply as a sales history of the account it names, and the held question as its sales, where the offline one reads whispers
class LiveReading extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const focus = req.text === REPLY ? 'sales_history' : req.text === HELD ? 'headline' : null;
    return focus
      ? {
          ...c,
          intent: 'revenue_facts',
          focus,
          requiresClarification: false,
          clarificationQuestion: null,
          entities: { ...c.entities, customerName: req.text === REPLY ? 'RTK Incorporated' : 'RTKA Incorporated' },
        }
      : c;
  }
}

const scope: PermissionScope = scopeFromToken('dana');
const offered = ['PDQ INCORPORATED (CONTRACTOR)', 'COMAX INCORPORATED (INDUSTRIAL)'];

async function replied(said: string) {
  const state = new ConversationStateStore();
  const session = state.getOrCreate('C', scope);
  session.pendingClarification = {
    question: `Which one - ${offered.join(' or ')}?`,
    expecting: 'customer',
    candidates: offered,
    originalText: HELD,
  };
  state.save(session);
  const data = new Initialisms();
  const cache = new CacheService();
  const realtime = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new LiveReading()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    state,
  );
  return realtime.executeToolCall(
    scope,
    { sessionId: 'C', callId: 'c', name: 'AskNudge', arguments: { heard: said, asked: said } },
    randomUUID(),
  );
}

describe('a reply turning down the accounts offered, out loud', () => {
  it('answers the sales over the last year held for it, about the account it names', async () => {
    const r = await replied(REPLY);
    expect(r.customerName).toBe('R T K INC');
    expect(r.result.spoken).not.toMatch(/quarter by quarter/i);
    expect(r.result.spoken).toMatch(/over the last year/i);
  });

  it('answers a new question asked in the same breath as that question', async () => {
    const r = await replied(NEW_QUESTION);
    expect(r.customerName).toBe('R T K INC');
    expect(r.result.spoken).not.toMatch(/over the last year/i);
  });
});
