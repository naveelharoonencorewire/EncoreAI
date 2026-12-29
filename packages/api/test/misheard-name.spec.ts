import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { pickByLabel } from '@nudge/shared';
import type { RealtimeToolCallRequest, RealtimeToolCallResult } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the spoken model can write "Park Solutions LLC" for "Power Solutions LLC", and the rep must not then be asked to pick from 15 accounts

const scope = scopeFromToken('dana');

function voice(state = new ConversationStateStore()): RealtimeService {
  const data = new MockDataProvider();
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

async function say(
  svc: RealtimeService,
  name: string,
  args: RealtimeToolCallRequest['arguments'],
  session = 's1',
): Promise<RealtimeToolCallResult> {
  return (await svc.executeToolCall(scope, { sessionId: session, callId: 'c', name, arguments: args }, randomUUID())).result;
}

describe('a reply naming the type of one account offered', () => {
  const offered = ['UNITED ELECTRIC SUPP (INTERNAL)', 'UNITED ELECTRICAL SE (CONTRACTOR)'];

  it('picks the one carrying that type', () => {
    expect(pickByLabel('Contractor.', offered)).toBe('UNITED ELECTRICAL SE (CONTRACTOR)');
    expect(pickByLabel('the internal one', offered)).toBe('UNITED ELECTRIC SUPP (INTERNAL)');
  });

  it('picks nothing where no type is said or two share it', () => {
    expect(pickByLabel('yes', offered)).toBeNull();
    expect(pickByLabel('contractor', ['A (CONTRACTOR)', 'B (CONTRACTOR)'])).toBeNull();
  });
});

describe('an account name the spoken model misheard, on the typed pipeline', () => {
  it('takes the account the rep said whole over the slot the model filled', async () => {
    const r = await say(voice(), 'GetRevenueSummary', {
      customerName: 'Zebra Holdings',
      heard: 'what are the sales for Williams Collective',
    });
    expect(r.outcome).toBe('answered');
    expect(r.written).toContain('Williams Collective');
  });

  it('still says a company that is none of theirs is none of theirs', async () => {
    const svc = voice();
    const asked = await say(svc, 'GetRevenueSummary', { customerName: 'Zebra Holdings', heard: 'what are the sales for zebra holdings' });
    expect(asked.written).toContain("I can't find Zebra Holdings in your accounts. Shall I look them up on the web?");
    const r = await say(svc, 'GetRevenueSummary', { customerName: 'Zebra Holdings', heard: 'yes', asked: 'yes' });
    expect(r.figures.filter((f) => !/isn't one of your accounts/.test(f))).toEqual([]);
    expect(r.spoken).toMatch(/^Zebra Holdings isn't one of your accounts/);
  });
});
