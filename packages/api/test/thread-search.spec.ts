import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { ThreadMessage } from '@nudge/shared';
import { threadSearchTerms } from '@nudge/shared';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { ThreadStore } from '../src/conversation/thread.store';
import { searchExcerpt } from '../src/conversation/thread-search';

const owner = { tenantId: '1002', userId: 'dana' };
const message = (text: string, role: 'user' | 'assistant' = 'assistant'): ThreadMessage => ({
  id: randomUUID(),
  role,
  text,
  answer: null,
  outcome: null,
  dataAsOf: null,
  at: new Date().toISOString(),
});

describe.each([
  ['memory', () => new InMemoryThreadRepository()],
  ['sqlite', () => new SqliteThreadRepository(':memory:')],
] as const)('conversation search (%s)', (_name, make) => {
  it('finds titles and later messages with every keyword, regardless of case', async () => {
    const repo = make();
    const thread = await repo.ensure(owner, 's1', undefined, 'Call preparation');
    await repo.append(thread.id, message('What about Williams?', 'user'));
    await repo.append(thread.id, message('Their gross margin increased.'));
    const titleOnly = await repo.ensure(owner, 's2', undefined, 'Williams pricing');
    const store = new ThreadStore(repo);
    const result = await store.search(owner, 'WILLIAMS margin');
    expect(result.results.map((r) => r.id)).toEqual([thread.id]);
    expect(result.results[0]).toMatchObject({ title: 'Call preparation', messageCount: 2 });
    expect(result.results[0].excerpt).toContain('Williams');
    expect((await store.search(owner, 'pricing')).results[0].id).toBe(titleOnly.id);
  });

  it('keeps another user and another distributor out of both results and excerpts', async () => {
    const repo = make();
    for (const other of [
      { ...owner, userId: 'marcus' },
      { ...owner, tenantId: '1014' },
    ]) {
      const t = await repo.ensure(other, 's', undefined, 'Williams');
      await repo.append(t.id, message('Confidential margin'));
    }
    expect((await new ThreadStore(repo).search(owner, 'Williams')).results).toEqual([]);
    expect((await new ThreadStore(repo).search(owner, 'confidential')).results).toEqual([]);
  });

  it('supports quoted phrases and treats wildcard and injection characters literally', async () => {
    const repo = make();
    const t = await repo.ensure(owner, 's', undefined, 'Unusual terms');
    await repo.append(t.id, message('Gross margin for [A_B] is 10%.'));
    const store = new ThreadStore(repo);
    expect((await store.search(owner, '"gross margin"')).results).toHaveLength(1);
    expect((await store.search(owner, '"margin gross"')).results).toHaveLength(0);
    expect((await store.search(owner, '[A_B]')).results).toHaveLength(1);
    expect((await store.search(owner, '%')).results).toHaveLength(1);
    expect((await store.search(owner, "' OR 1=1 --")).results).toHaveLength(0);
  });

  it('finds voice messages and centers bounded excerpts around a late match', async () => {
    const repo = make();
    const t = await repo.ensure(owner, 's', undefined, 'Voice conversation');
    await repo.append(
      t.id,
      message('Earlier discussion. '.repeat(100) + 'Inventory shortage at Williams. ' + 'Later discussion. '.repeat(100)),
    );
    const r = await new ThreadStore(repo).search(owner, 'inventory');
    expect(r.results[0].excerpt).toContain('Inventory');
    expect(r.results[0].excerpt.length).toBeLessThanOrEqual(242);
    expect(r.results[0].excerpt).toMatch(/^….*…$/);
  });

  it('pages matching conversations without duplicates and gives a terminal page', async () => {
    const repo = make();
    for (let i = 0; i < 23; i++) await repo.ensure(owner, String(i), undefined, `Williams ${i}`);
    const store = new ThreadStore(repo);
    const first = await store.search(owner, 'Williams');
    expect(first.results).toHaveLength(20);
    expect(first.nextOffset).toBe(20);
    const second = await store.search(owner, 'Williams', first.nextOffset!);
    expect(second.results).toHaveLength(3);
    expect(second.nextOffset).toBeNull();
    expect(new Set([...first.results, ...second.results].map((t) => t.id)).size).toBe(23);
  });

  it('rejects invalid inputs and returns no results for empty or unmatched searches', async () => {
    const store = new ThreadStore(make());
    expect(await store.search(owner, '   ')).toEqual({ results: [], nextOffset: null });
    expect(await store.search(owner, 'missing')).toEqual({ results: [], nextOffset: null });
    for (const offset of [-1, 1.5, NaN, 100001]) await expect(store.search(owner, 'sales', offset)).rejects.toThrow();
    await expect(store.search(owner, 'x'.repeat(201))).rejects.toThrow();
    await expect(store.search(owner, 'one two three four five six seven eight nine')).rejects.toThrow();
  });
});

it('parses phrases, normalizes case, and deduplicates terms', () => {
  expect(threadSearchTerms('Williams "gross margin" WILLIAMS')).toEqual(['williams', 'gross margin']);
  expect(searchExcerpt('  Sales\n  by month ', ['sales'])).toBe('Sales by month');
});
