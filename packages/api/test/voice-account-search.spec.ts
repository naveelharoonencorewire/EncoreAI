import { describe, expect, it, vi } from 'vitest';
import { ASK_TOOL, CLARIFY_MAX } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { CacheService } from '../src/cache/cache.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ValidationService } from '../src/validation/validation.service';
import { router } from './support/pipeline';

const baseScope = scopeFromToken('dana');
const scope = { ...baseScope, custIds: [...baseScope.custIds, 990] };
const names = ['Williams Township', 'Williams Electric', 'Williams Supply', 'Williams Contracting'];
class FourWilliams extends MockDataProvider {
  override async listCustomers(ids: number[]) {
    const rows = await super.listCustomers(ids);
    if (ids.includes(990)) rows.push({ custId: 990, name: names[3], customerType: 'Industrial', aliases: [] });
    return rows.slice(0, 4).map((c, i) => ({ ...c, name: names[i], aliases: [] }));
  }
}
function setup() {
  const data = new FourWilliams();
  const cache = new CacheService();
  const resolver = new EntityResolutionService(data, cache);
  const service = new RealtimeService(
    resolver,
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
  const call = (words: string, name = ASK_TOOL, customerName?: string, who = scope) =>
    service.executeToolCall(
      who,
      {
        sessionId: 'search',
        callId: 'test',
        name,
        arguments: { heard: words, asked: words, customerName, view: 'lapsed' },
      },
      'search',
    );
  return { data, resolver, call };
}

describe('spoken account choices and scoped name search', () => {
  it('shows all four ambiguous matches and speaks them in stable numbered pages', async () => {
    const { call } = setup();
    const first = await call('What has Williams stopped buying?', 'GetCustomerItems', 'Williams');
    expect(first.result.outcome).toBe('clarify');
    expect(first.result.clarificationOptions).toHaveLength(4);
    expect(first.result.spokenChoicePage).toBe(true);
    expect(first.result.spoken).toContain('1. Williams Township');
    expect(first.result.spoken).not.toContain('Williams Contracting');
    const rest = await call('More choices');
    expect(rest.result.clarificationOptions).toEqual(first.result.clarificationOptions);
    expect(rest.result.spoken).toContain('4. Williams Contracting');
    const selected = await call('option 4');
    expect(selected.result.outcome).toBe('answered');
    expect(selected.customerName).toBe('Williams Contracting');
    expect(selected.served).toBe('GetCustomerItems');
  });

  it('repeats missing choices without asking the rep for a longer name', async () => {
    const { call } = setup();
    const first = await call('What has Williams stopped buying?', 'GetCustomerItems', 'Williams');
    const again = await call("I don't see any options on my screen. Give them to me.");
    expect(again.result.clarificationOptions).toEqual(first.result.clarificationOptions);
    expect(again.result.spoken).toContain('1. Williams Township');
  });

  it.each(['Give me all the accounts with the word Williams in it.', 'Find accounts containing Williams', 'List customers named Williams'])(
    'uses the existing scoped search for %s',
    async (words) => {
      const { call, data } = setup();
      const read = vi.spyOn(data, 'searchCustomers');
      const result = await call(words);
      expect(read).toHaveBeenCalledWith(scope.custIds, 'Williams', 0, CLARIFY_MAX);
      expect(result.result.outcome).toBe('clarify');
      expect(result.result.clarificationOptions).toHaveLength(4);
      expect(result.custId).toBeNull();
      expect(result.result.spoken).not.toMatch(/can't look up|not supported/i);
    },
  );

  it('filters any provider result outside the signed account assignment', async () => {
    const { data, resolver } = setup();
    vi.spyOn(data, 'searchCustomers').mockResolvedValue({
      customers: [{ custId: 999999, name: 'Williams Private', aliases: [], customerType: 'Industrial' }],
      hasMore: false,
    });
    expect((await resolver.searchAccounts('Williams', scope)).candidates).toEqual([]);
  });

  it("does not repeat another user's choices", async () => {
    const { call } = setup();
    await call('What has Williams stopped buying?', 'GetCustomerItems', 'Williams');
    const result = await call('Give me the options', ASK_TOOL, undefined, { ...scope, userId: 'other', custIds: [] });
    expect(result.result.clarificationOptions ?? []).toEqual([]);
  });
});
