import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { GeneratedAnswer, TableSourceSnapshot } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ConversationStateStore } from '../src/conversation/state.store';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { publicAnswer, tablePage } from '../src/conversation/source-tables';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { EntityContext } from '../src/data/entity-context.service';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { pipeline } from './support/pipeline';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { metricTables } from '../src/answer/table-evidence';

const scope = scopeFromToken('dana');
function app(repo: ThreadRepository = new InMemoryThreadRepository(), data = new MockDataProvider()) {
  const threads = new ThreadStore(repo);
  const p = pipeline({ data, state: new ConversationStateStore() });
  const controller = new ConversationController(
    p,
    threads,
    { record: vi.fn() } as unknown as TelemetryService,
    { append: vi.fn() } as unknown as TranscriptLog,
    data,
    new EntityContext(0),
  );
  return { repo, threads, controller, data };
}

describe('table citations retain the evidence behind a saved answer', () => {
  it('sends references with the answer and only loads source rows when requested', async () => {
    const { controller, repo } = app();
    const response = await controller.message(scope, 'test', {
      sessionId: 'tables',
      text: 'What are the annual sales for Williams Collective?',
    });
    expect(response.outcome).toBe('answered');
    expect(response.messageId).toBeTruthy();
    expect(response.answer?.tableSources?.length).toBeGreaterThan(0);
    expect(response.answer).not.toHaveProperty('tableSnapshots');
    const source = response.answer!.tableSources![0];
    expect(source).not.toHaveProperty('rows');
    const stored = await repo.get(response.threadId, scope);
    expect(stored?.messages.find((m) => m.id === response.messageId)?.answer?.tableSnapshots?.[0].rows.length).toBeGreaterThan(0);
    const page = await controller.sourceTable(scope, response.threadId, response.messageId!, source.id);
    expect(page.table).toBe('NudgeRevenueTable');
    expect(page.rows.some((r) => String(r.cells.fields).includes('CurrentAnnualSales'))).toBe(true);
    expect(page.rows.every((r) => r.cells.customer === 'Williams Collective')).toBe(true);
    const reopened = await controller.thread(scope, response.threadId);
    const saved = reopened.messages.find((m) => m.id === response.messageId)!.answer!;
    expect(saved.tableSources).toEqual(response.answer!.tableSources);
    expect(saved).not.toHaveProperty('tableSnapshots');
  });

  it('preserves original values across later data changes and a new controller', async () => {
    const a = app();
    const response = await a.controller.message(scope, 'test', {
      sessionId: 'tables',
      text: 'What are the annual sales for Williams Collective?',
    });
    const source = response.answer!.tableSources![0];
    const original = await a.controller.sourceTable(scope, response.threadId, response.messageId!, source.id);
    const laterData = new MockDataProvider();
    const read = vi.spyOn(laterData, 'getRevenueSummary').mockRejectedValue(new Error('Data has moved on'));
    const reopened = app(a.repo, laterData);
    const old = await reopened.controller.sourceTable(scope, response.threadId, response.messageId!, source.id);
    expect(old).toEqual(original);
    expect(read).not.toHaveBeenCalled();
  });

  it('keeps evidence through SQLite serialization', async () => {
    const repo = new SqliteThreadRepository(':memory:');
    const first = app(repo);
    const answer = await first.controller.message(scope, 'test', {
      sessionId: 'sqlite',
      text: 'What are the annual sales for Williams Collective?',
    });
    const source = answer.answer!.tableSources![0];
    const restarted = app(repo);
    const page = await restarted.controller.sourceTable(scope, answer.threadId, answer.messageId!, source.id);
    expect(page.rowCount).toBe(source.rowCount);
    expect(page.capturedAt).toBe(source.capturedAt);
  });

  it('captures average order value inputs and the actual calculation', async () => {
    const a = app();
    const answer = await a.controller.message(scope, 'test', {
      sessionId: 'orders',
      text: 'What is the average order value for Williams Collective?',
    });
    const pages = await Promise.all(
      answer.answer!.tableSources!.map((s) => a.controller.sourceTable(scope, answer.threadId, answer.messageId!, s.id)),
    );
    const average = pages.flatMap((p) => p.rows).find((r) => r.cells.metric === 'Average order value');
    expect(average?.cells.calculation).toContain('CurrentAnnualSales ÷ TotalOrders');
    expect(average?.cells.inputs).toContain('CurrentAnnualSales =');
    expect(average?.highlighted).toContain('value');
    expect(average?.cells.value).toBeTruthy();
  });

  it('rechecks customer, tenant, owner and feed access when an old source is opened', async () => {
    const a = app();
    const response = await a.controller.message(scope, 'test', {
      sessionId: 'tables',
      text: 'What are the annual sales for Williams Collective?',
    });
    const ref = response.answer!.tableSources![0];
    for (const other of [
      { ...scope, userId: 'another-user' },
      { ...scope, tenantId: 'another-tenant' },
      { ...scope, custIds: [] },
      { ...scope, allowedCategories: [] },
    ]) {
      await expect(a.controller.sourceTable(other, response.threadId, response.messageId!, ref.id)).rejects.toThrow();
    }
    const reduced = await a.controller.thread({ ...scope, allowedCategories: [] }, response.threadId);
    expect(reduced.messages.find((m) => m.id === response.messageId)?.answer?.tableSources).toBeUndefined();
    await expect(a.controller.sourceTable(scope, 'bad-id', response.messageId!, ref.id)).rejects.toThrow();
  });
});

const sample = (): TableSourceSnapshot => ({
  id: randomUUID(),
  title: 'Test evidence',
  table: 'NudgeRevenueTable',
  tenantId: scope.tenantId,
  customerId: 1,
  categories: ['Pricing'],
  asOf: '2026-01-31',
  capturedAt: '2026-02-01T00:00:00Z',
  rowCount: 121,
  partial: false,
  columns: [
    { id: 'metric', label: 'Metric' },
    { id: 'value', label: 'Value' },
  ],
  rows: Array.from({ length: 121 }, (_, i) => ({
    id: String(i),
    sortValues: { value: i - 60 },
    cells: { metric: `Metric ${i}`, value: `$${i - 60}` },
  })),
});
function containing(source: TableSourceSnapshot): GeneratedAnswer {
  return { spoken: '', written: '', factualClaims: [], suggestedTalkingPoints: [], tableSnapshots: [source] };
}

describe('source table paging, filtering and sorting', () => {
  it('sorts numerically and filters before paging without modifying the saved snapshot', () => {
    const source = sample();
    const a = containing(source);
    const page = tablePage(a, source.id, scope, { sort: 'value', direction: 'desc', offset: '50' });
    expect(page.rows).toHaveLength(50);
    expect(page.rows[0].cells.value).toBe('$10');
    expect(page.nextOffset).toBe(100);
    expect(source.rows[0].cells.value).toBe('$-60');
    expect(tablePage(a, source.id, scope, { offset: '100' }).rows).toHaveLength(21);
    const filtered = tablePage(a, source.id, scope, { filter: 'Metric 120' });
    expect(filtered.rowCount).toBe(1);
    expect(filtered.nextOffset).toBeNull();
  });
  it.each([{ sort: 'notAColumn' }, { offset: '-1' }, { offset: ['0'] }, { direction: 'DROP TABLE' }, { filter: 'x'.repeat(121) }])(
    'rejects invalid table parameters %j',
    (query) => {
      const source = sample();
      expect(() => tablePage(containing(source), source.id, scope, query)).toThrow();
    },
  );
  it('does not publish pricing inputs to a user whose Pricing feed has been removed', () => {
    const source = sample();
    const narrow = { ...scope, allowedCategories: scope.allowedCategories.filter((c) => c !== 'Pricing') };
    expect(publicAnswer(containing(source), narrow)?.tableSources).toBeUndefined();
    expect(() => tablePage(containing(source), source.id, narrow, {})).toThrow();
  });
  it('keeps citations from all parts of a combined answer', () => {
    const one = containing(sample()),
      two = containing(sample());
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    expect(answers.withParts(one, [two], true).answer.tableSnapshots).toHaveLength(2);
    expect(answers.withParts(one, [two], false).answer.tableSnapshots).toHaveLength(2);
  });
  it('requires both input feeds for a calculation that exposes sales and order counts', () => {
    const a = metricTables(
      { custId: 1, name: 'A', customerType: null },
      '2026-01-31',
      [
        {
          key: 'aov',
          label: 'AOV',
          display: '$25',
          value: 25,
          origin: {
            table: 'NudgeRevenueTable',
            fields: [],
            category: 'Operations',
            requiredCategories: ['Revenue', 'Operations'],
            inputs: { sales: 100, orders: 4 },
          },
        },
      ],
      'Annual',
    );
    a[0].tenantId = scope.tenantId;
    expect(() => tablePage(containing(a[0]), a[0].id, { ...scope, allowedCategories: ['Operations'] }, {})).toThrow();
  });
});
