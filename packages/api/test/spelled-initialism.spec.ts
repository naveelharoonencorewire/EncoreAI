import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { pickByLabel } from '@nudge/shared';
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

// an initialism stored letter by letter is said as one word, and two other names ending INCORPORATED share the rest of what was heard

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

const scope: PermissionScope = scopeFromToken('dana');

function resolver(): EntityResolutionService {
  return new EntityResolutionService(new Initialisms(), new CacheService());
}

function voice(state = new ConversationStateStore()): RealtimeService {
  const data = new Initialisms();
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

describe('a spelled-out initialism heard as one word', () => {
  it('finds R T K INC for "RTK Incorporated"', async () => {
    const r = await resolver().resolve('RTK Incorporated', scope, 'voice');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('R T K INC');
  });

  it('still finds an account ending INCORPORATED by its own word', async () => {
    const r = await resolver().resolve('PDQ Incorporated', scope, 'voice');
    expect(r.customer?.name).toBe('PDQ INCORPORATED');
  });

  it('offers nothing for a company sharing only the word incorporated', async () => {
    const r = await resolver().resolve('Zenith Incorporated', scope, 'voice');
    expect(r.status).toBe('none');
  });
});

describe('a reply turning down the accounts offered', () => {
  const offered = ['PDQ INCORPORATED (CONTRACTOR)', 'COMAX INCORPORATED (INDUSTRIAL)'];
  const reply = "None of those. I want RTK Incorporated. They're a contractor.";

  it('picks none of them for the type it describes another account by', () => {
    expect(pickByLabel(reply, offered)).toBeNull();
    expect(pickByLabel('neither, the contractor I meant is RTK', offered)).toBeNull();
  });

  it('still picks the one carrying a type said alone', () => {
    expect(pickByLabel('the contractor', offered)).toBe(offered[0]);
    expect(pickByLabel('I meant the one that is a contractor', offered)).toBe(offered[0]);
  });

  it('is answered about the account it names, out loud', async () => {
    const state = new ConversationStateStore();
    const session = state.getOrCreate('C', scope);
    session.pendingClarification = {
      question: `Which one - ${offered.join(' or ')}?`,
      expecting: 'customer',
      candidates: offered,
      originalText: 'Show me monthly sales for RTK Incorporated over the last 12 months.',
    };
    state.save(session);
    const r = await voice(state).executeToolCall(
      scope,
      {
        sessionId: 'C',
        callId: 'c',
        name: 'GetRevenueSummary',
        arguments: { customerName: 'RTK Incorporated', heard: reply, asked: reply },
      },
      randomUUID(),
    );
    expect(r.customerName).not.toBe('PDQ INCORPORATED');
    expect(r.customerName).toBe('R T K INC');
  });
});
