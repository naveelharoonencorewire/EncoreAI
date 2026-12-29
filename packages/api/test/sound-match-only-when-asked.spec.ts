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

// out loud a short reply with an account in play is no name, so it is matched by sound only while an account question is open

const scope: PermissionScope = scopeFromToken('dana');
const IN_PLAY = scope.custIds[0];
const SOUNDALIKE = scope.custIds[1];

class WithSoundalike extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) =>
      c.custId === SOUNDALIKE ? { ...c, name: 'KITCHEN ME NOW', customerType: 'CONTRACTOR', aliases: [] } : c,
    );
  }
}

function voice(state: ConversationStateStore): RealtimeService {
  const data = new WithSoundalike();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    state,
  );
}

async function inPlay(state: ConversationStateStore): Promise<string> {
  const [held] = await new WithSoundalike().listCustomers([IN_PLAY]);
  const session = state.getOrCreate('S', scope);
  session.activeCustomer = { custId: held.custId, name: held.name, customerType: held.customerType };
  state.save(session);
  return held.name;
}

describe('a short spoken reply with an account in play', () => {
  it('keeps the account in play for "Show me."', async () => {
    const state = new ConversationStateStore();
    const name = await inPlay(state);
    const r = await voice(state).executeToolCall(
      scope,
      { sessionId: 'S', callId: 'c', name: 'GetRevenueSummary', arguments: { customerName: name, heard: 'Show me.', asked: 'Show me.' } },
      randomUUID(),
    );
    expect(r.result.written).not.toContain('KITCHEN ME NOW');
    expect(r.result.outcome).not.toBe('clarify');
    expect(r.customerName).toBe(name);
  });

  it('still matches by sound while an account question is open', async () => {
    const state = new ConversationStateStore();
    const name = await inPlay(state);
    const session = state.getOrCreate('S', scope);
    session.pendingClarification = { question: 'Which account?', expecting: 'customer', candidates: [], originalText: 'Show me sales' };
    state.save(session);
    const r = await voice(state).executeToolCall(
      scope,
      { sessionId: 'S', callId: 'c', name: 'GetRevenueSummary', arguments: { customerName: name, heard: 'Show me.', asked: 'Show me.' } },
      randomUUID(),
    );
    expect(r.result.written).toContain('KITCHEN ME NOW');
  });
});
