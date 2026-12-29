import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { PermissionScope } from '@nudge/shared';
import { RECOMMEND_TOOL } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// a recommendation must not read the year's sales for a rep whose Revenue feed is off, when the revenue tool itself serves them nothing

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

// every category switched off, which is the shape a deactivated feed record produces
const noFeeds: PermissionScope = { ...scopeFromToken('dana'), allowedCategories: [] };
const noRevenue: PermissionScope = {
  ...scopeFromToken('dana'),
  allowedCategories: ['Operations', 'Pricing', 'Trending', 'Monthly', 'Briefing', 'Inventory'],
};

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

const money = /\$\d/;

describe('a recommendation follows the Revenue feed the way the fact tools do', () => {
  it('serves no figure, no group and no maker when the feed is off', async () => {
    const b = await router().runRecommendation({ customer: williams, scope: noRevenue, groupQuery: 'lighting' });
    expect(b.strengths).toEqual([]);
    expect(b.gaps).toEqual([]);
    expect(b.makersTheyBuy).toEqual([]);
    expect(b.pool).toBeNull();
    // the whispers from the feeds still held are theirs to hear, so the only facts left are those and nothing off the revenue tables
    expect(b.facts.every((f) => b.whispers.includes(f.display))).toBe(true);
  });

  it('serves nothing at all when every feed is off', async () => {
    const b = await router().runRecommendation({ customer: williams, scope: noFeeds, groupQuery: null });
    expect(b.facts).toEqual([]);
  });

  it('still serves the figures to a rep who holds the feed', async () => {
    const b = await router().runRecommendation({ customer: williams, scope: scopeFromToken('dana'), groupQuery: null });
    expect(b.facts.some((f) => money.test(f.display))).toBe(true);
  });

  it('typed, a rep without the feed hears no figure by way of a recommendation', async () => {
    const r = await pipeline().run('rf1', noFeeds, 'what should I lead with for Williams Collective', randomUUID());
    expect(r.intent).toBe('recommendation');
    expect(`${r.answer?.spoken ?? ''}\n${r.answer?.written ?? ''}`).not.toMatch(money);
    expect(r.answer?.factualClaims ?? []).toEqual([]);
  });

  it('spoken, the same rep is handed no figure the model could voice', async () => {
    const out = await voice().executeToolCall(
      noFeeds,
      {
        sessionId: 'rf',
        callId: 'c1',
        name: RECOMMEND_TOOL,
        arguments: { customerName: 'Williams Collective', asked: 'what should I lead with' },
      },
      'x1',
    );
    expect(out.result.figures).toEqual([]);
    expect(`${out.result.spoken}\n${out.result.written}`).not.toMatch(money);
  });
});
