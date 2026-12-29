import { describe, expect, it, vi } from 'vitest';
import { validateAccountMentions } from '../src/conversation/account-mentions';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';

const scope = scopeFromToken('marcus');
const first = { custId: 1, name: 'Same Name', customerType: 'Government', accountNumber: 'A-1' };
const second = { custId: 165, name: 'Same Name', customerType: 'Government', accountNumber: 'A-2' };
function dataWithDuplicateNames() {
  const data = new MockDataProvider();
  vi.spyOn(data, 'listCustomers').mockImplementation(async (ids) =>
    [first, second].filter((a) => ids.includes(a.custId)).map((a) => ({ ...a, aliases: [] })),
  );
  return data;
}

describe('selected account IDs are validated before using them', () => {
  it('keeps existing clients working and accepts valid selections', async () => {
    const data = dataWithDuplicateNames();
    expect(await validateAccountMentions('hello', undefined, scope, data)).toEqual([]);
    expect(await validateAccountMentions('Brief Same Name', [{ custId: 165, start: 6, end: 15 }], scope, data)).toEqual([second]);
  });
  it('rejects another account without reading it', async () => {
    const data = dataWithDuplicateNames();
    await expect(validateAccountMentions('Other', [{ custId: 999, start: 0, end: 5 }], scope, data)).rejects.toMatchObject({ status: 403 });
    expect(data.listCustomers).not.toHaveBeenCalled();
  });
  it('rejects a formerly selected ID after permissions change', async () => {
    await expect(
      validateAccountMentions('Same Name', [{ custId: 165, start: 0, end: 9 }], { ...scope, custIds: [1] }, dataWithDuplicateNames()),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('rejects missing accounts, edited labels and forged ranges', async () => {
    const data = dataWithDuplicateNames();
    for (const raw of [
      null,
      {},
      [{ custId: 1, start: -1, end: 9 }],
      [{ custId: 1, start: 0, end: 90 }],
      [{ custId: '1', start: 0, end: 9 }],
      [{ custId: 1, start: 0, end: 8 }],
      Array(11).fill({ custId: 1, start: 0, end: 9 }),
      [
        { custId: 1, start: 0, end: 9 },
        { custId: 1, start: 0, end: 9 },
      ],
    ]) {
      await expect(validateAccountMentions('Same Name', raw, scope, data)).rejects.toMatchObject({ status: 400 });
    }
    vi.mocked(data.listCustomers).mockResolvedValue([]);
    await expect(validateAccountMentions('Same Name', [{ custId: 1, start: 0, end: 9 }], scope, data)).rejects.toMatchObject({
      status: 403,
    });
  });
  it('supports multiple selections and deduplicates repeated mentions of an account', async () => {
    const data = dataWithDuplicateNames();
    expect(
      await validateAccountMentions(
        'Same Name and Same Name',
        [
          { custId: 1, start: 0, end: 9 },
          { custId: 165, start: 14, end: 23 },
        ],
        scope,
        data,
      ),
    ).toEqual([first, second]);
    expect(
      await validateAccountMentions(
        'Same Name and Same Name',
        [
          { custId: 1, start: 0, end: 9 },
          { custId: 1, start: 14, end: 23 },
        ],
        scope,
        data,
      ),
    ).toEqual([first]);
  });
  it('rejects forged mentions embedded inside a different account name', async () => {
    const data = dataWithDuplicateNames();
    await expect(validateAccountMentions('Same NameX', [{ custId: 1, start: 0, end: 9 }], scope, data)).rejects.toMatchObject({
      status: 400,
    });
    await expect(validateAccountMentions('XSame Name', [{ custId: 1, start: 1, end: 10 }], scope, data)).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe('explicit selections resolve accurately without changing other requests', () => {
  it('disambiguates identical account names for just this request', async () => {
    const resolver = new EntityResolutionService(dataWithDuplicateNames(), new CacheService());
    expect((await resolver.resolve('Same Name', scope)).status).toBe('ambiguous');
    await resolver.withSelectedAccounts([second], scope, async () => {
      expect((await resolver.resolve('Same Name', scope)).customer?.custId).toBe(165);
      expect((await resolver.accountNamedIn('Brief Same Name', scope))?.custId).toBe(165);
    });
    expect((await resolver.resolve('Same Name', scope)).status).toBe('ambiguous');
  });
  it('isolates concurrent requests and refuses selection context from another distributor', async () => {
    const resolver = new EntityResolutionService(dataWithDuplicateNames(), new CacheService());
    const results = await Promise.all(
      [first, second].map((a) =>
        resolver.withSelectedAccounts([a], scope, async () => {
          await Promise.resolve();
          return (await resolver.resolve('Same Name', scope)).customer?.custId;
        }),
      ),
    );
    expect(results).toEqual([1, 165]);
    await resolver.withSelectedAccounts([second], scope, async () => {
      expect(resolver.selectedAccounts({ ...scope, tenantId: 'another' })).toEqual([]);
      expect(resolver.selectedAccounts({ ...scope, custIds: [1] })).toEqual([]);
    });
  });
  it('uses both selected IDs for comparison even when the names are identical', async () => {
    const resolver = new EntityResolutionService(dataWithDuplicateNames(), new CacheService());
    await resolver.withSelectedAccounts([first, second], scope, async () => {
      expect((await resolver.accountsNamedIn('Compare Same Name and Same Name', scope)).map((a) => a.custId)).toEqual([1, 165]);
      expect((await resolver.resolve('Same Name (account A-2)', scope)).customer?.custId).toBe(165);
    });
  });
  it('runs selected accounts through the real pipeline and retains ordinary follow-up behavior', async () => {
    const data = dataWithDuplicateNames();
    const cache = new CacheService();
    const llm = new FakeLlmProvider();
    const pipeline = new PipelineService(
      new ClassificationService(llm),
      new EntityResolutionService(data, cache),
      new SalesToolRouter(data, cache),
      new AnswerGenerationService(llm),
      new ValidationService(),
      new ConversationStateStore(),
    );
    const result = await pipeline.run('mention-test', scope, 'What is the revenue for Same Name?', 'test', undefined, undefined, [second]);
    expect(result.outcome).toBe('answered');
    expect(result.resolvedCustId).toBe(165);
    const followUp = await pipeline.run('mention-test', scope, 'What about their returns?', 'follow-up');
    expect(followUp.outcome).toBe('answered');
    expect(followUp.resolvedCustId).toBe(165);
    const ordinary = await pipeline.run('new-session', scope, 'What is the revenue for Same Name?', 'ordinary');
    expect(ordinary.outcome).toBe('clarify');
    const comparison = await pipeline.run('compare-mentions', scope, 'Compare Same Name and Same Name', 'compare', undefined, undefined, [
      first,
      second,
    ]);
    expect(comparison.outcome).toBe('answered');
    expect(comparison.tool).toBe('GetAccountScorecard');
  });
});
