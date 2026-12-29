import { describe, expect, it } from 'vitest';
import { INDUSTRY_TOOL } from '@nudge/shared';
import type { AccountItemList } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { itemsChart } from '../src/answer/answer-charts';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { ConversationStateStore } from '../src/conversation/state.store';
import { chartRequest, NO_CHART } from '../src/pipeline/chart-request';
import { pipeline } from './support/pipeline';
import { spokenApp } from './support/spoken-app';
import { toClassification } from '../src/realtime/voice-turn';

const scope = scopeFromToken('dana');

describe('charts requested through voice', () => {
  it.each([
    'Can you visualize that?',
    'Visualize that for me',
    'Turn this into a graph',
    'Show me a visualization of that',
    'Can you show me a visual of that?',
    'Show me visuals of that',
  ])('shows the preceding spoken answer without another lookup: %s', async (question) => {
    const state = new ConversationStateStore();
    const p = pipeline({ state });
    const first = await p.run('voice-chart', scope, 'Show monthly sales for Williams Collective', 'first', undefined, {});
    expect(first.outcome).toBe('answered');
    expect(first.answer?.chart).toBeUndefined();
    const candidate = state.getOrCreate('voice-chart', scope).pendingChart?.chart;
    expect(candidate?.kind).toBe('line');
    const next = await p.run('voice-chart', scope, question, 'next', undefined, {});
    expect(next.outcome).toBe('answered');
    expect(next.answer?.chart).toEqual(candidate);
    expect(next.tool).toBeNull();
    expect(next.llmCalls).toEqual([]);
  });

  it('saves a voice chart on its spoken line and restores its data in another voice session', async () => {
    const repo = new InMemoryThreadRepository();
    const a = spokenApp(repo, scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    await a.say(session.sessionId, 'Show monthly sales for Williams Collective');
    const { result, threadId } = await a.say(session.sessionId, 'Visualize that for me');
    expect(result.chart?.kind).toBe('line');
    const thread = await a.text.thread(scope, threadId!);
    expect(thread.messages.at(-1)?.answer?.chart).toEqual(result.chart);

    const b = spokenApp(repo, scope);
    const reopened = await b.voice.session(scope, { conversationId: 'reopened', threadId: threadId! });
    const pie = await b.say(reopened.sessionId, 'Make it a pie chart');
    expect(pie.result.chart?.kind).toBe('pie');
    expect(pie.result.chart?.points).toEqual(result.chart?.points);
  });

  it('uses the actual visualization request even when the voice model chooses the trade tool', async () => {
    const a = spokenApp(new InMemoryThreadRepository(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    await a.type('Show monthly sales for Williams Collective');
    const result = await a.voice.toolCall(scope, 'chart', {
      sessionId: session.sessionId,
      callId: 'chart',
      name: INDUSTRY_TOOL,
      arguments: { subject: 'plant processes', heard: 'Can you visualize that?' },
    });
    expect(result.chart?.kind).toBe('line');
    expect(result.written).not.toContain('plant');
  });

  it('does not carry a chart into another user, entity or narrower permission scope', async () => {
    const p = pipeline();
    await p.run('private', scope, 'Show monthly sales for Williams Collective', 'first', undefined, {});
    for (const other of [
      { ...scope, userId: 'other' },
      { ...scope, tenantId: 'other' },
      { ...scope, allowedCategories: [] },
    ]) {
      const result = await p.run('private', other, 'Chart that', 'next', undefined, {});
      expect(result.outcome).toBe('unsupported');
      expect(result.answer?.chart).toBeUndefined();
    }
  });

  it.each(['Can you visualize that?', 'Visualize the continuous process plants as a process flow', 'Draw a process diagram'])(
    'does not offer a plant diagram or ask for pasted content when it cannot draw: %s',
    async (question) => {
      const result = await pipeline().run('no-chart', scope, question, 'next', undefined, {});
      expect(result.outcome).toBe('unsupported');
      expect(result.answer?.chart).toBeUndefined();
      expect(result.answer?.written).not.toMatch(/paste|plant type|I can create/i);
      expect(result.llmCalls).toEqual([]);
    },
  );

  it('clears the old chart when a different topic is answered', async () => {
    const p = pipeline();
    await p.run('topic', scope, 'Show monthly sales for Williams Collective', 'first', undefined, {});
    await p.run('topic', scope, 'Hello', 'second', undefined, {});
    const result = await p.run('topic', scope, 'Visualize that for me', 'third', undefined, {});
    expect(result.answer?.chart).toBeUndefined();
    expect(result.answer?.written).toContain(NO_CHART);
  });

  it('replaces a prose fallback with an honest response to the continuous-plant visualization request', async () => {
    const result = await pipeline().run(
      'plant',
      scope,
      'So can you visualize the continuous process plants for me from what I said earlier?',
      'next',
      undefined,
      {},
    );
    expect(result.outcome).toBe('unsupported');
    expect(result.answer?.written).toBe(NO_CHART);
    expect(result.answer?.spoken).toBe(NO_CHART);
  });

  it('also charts a substantive spoken request directly', async () => {
    const result = await pipeline().run('direct', scope, 'Show monthly sales for Williams Collective as a chart', 'first', undefined, {});
    expect(result.outcome).toBe('answered');
    expect(result.answer?.chart?.kind).toBe('line');
  });

  it.each(['GetPeriodSales', 'GetWhispersByCategory', 'GetRevenueSummary'])(
    'delivers the same direct chart when the spoken model calls %s',
    async (name) => {
      const app = spokenApp(new InMemoryThreadRepository(), scope);
      const session = await app.voice.session(scope, { conversationId: 'direct-chart' });
      const result = await app.voice.toolCall(scope, 'direct-chart', {
        sessionId: session.sessionId,
        callId: 'direct',
        name,
        arguments: {
          customerName: 'Williams Collective',
          category: 'Monthly',
          period: 'last_6_months',
          heard: 'Show monthly sales for Williams Collective over the last twelve months as a chart',
        },
      });
      expect(result.outcome).toBe('answered');
      expect(result.chart?.kind).toBe('line');
      expect(result.chart?.title).toContain('Williams Collective');
      expect(result.chart?.points).toHaveLength(12);
      expect(result.chart).toMatchObject({
        unit: 'money',
        period: 'July 2024 to June 2025',
        source: 'their ledger, by calendar month',
        asOf: 'June 2025',
      });
    },
  );

  it('uses the dated monthly series when the previous last-year sales answer was an annual total', async () => {
    const p = pipeline();
    const words = 'What were my sales for the account Williams Collective over the last year?';
    const hint = toClassification(
      { name: 'GetRevenueSummary', callId: 'first', sessionId: 'annual-visual', arguments: { customerName: 'Williams Collective' } },
      words,
    )!;
    const first = await p.run('annual-visual', scope, words, 'first', undefined, { heard: words, hint });
    expect(first.intent).toBe('revenue_facts');
    expect(first.answer?.chart).toBeUndefined();
    const next = await p.run('annual-visual', scope, 'Can you show me a visual of that?', 'next', undefined, {});
    expect(next.outcome).toBe('answered');
    expect(next.answer?.chart?.kind).toBe('line');
    expect(next.answer?.chart?.points).toHaveLength(12);
    expect(next.resolvedCustId).toBe(first.resolvedCustId);
  });

  it.each(['Explain visual inspection of a motor', "Don't show me a visual of that", 'Give the figures without visuals'])(
    'does not mistake inspection or a declined visual for a chart request: %s',
    (words) => {
      expect(chartRequest(words).requested).toBe(false);
    },
  );

  it('keeps a request without a visualization text-only', () => {
    expect(chartRequest('Show monthly sales without a chart').requested).toBe(false);
  });

  it('does not accept an unknown tool merely because it carries a chart request', async () => {
    const a = spokenApp(new InMemoryThreadRepository(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    await a.type('Show monthly sales for Williams Collective');
    const result = await a.voice.toolCall(scope, 'chart', {
      sessionId: session.sessionId,
      callId: 'chart',
      name: 'UnapprovedTool',
      arguments: { heard: 'Can you visualize that?' },
    });
    expect(result.outcome).toBe('unsupported');
    expect(result.chart).toBeUndefined();
  });
});

describe('charts of products whose purchases stopped', () => {
  const stopped: AccountItemList = {
    customer: { custId: 1, name: 'Account A', customerType: null },
    title: 'items they bought from 4 April 2025 to 2 April 2026 and have not bought since',
    source: 'MainSlsHist',
    asOf: 'September 2026',
    partial: false,
    items: ['Product A', 'Product B'].map((label, i) => ({
      label,
      facts: [
        { key: 'item_was_worth', label: 'Sales in that period', value: i ? 130 : 376, display: i ? '$130' : '$376' },
        { key: 'item_last_bought', label: 'Last bought', value: null, display: '2026-03-19' },
      ],
    })),
  };

  it('uses historical sales and the exact purchase period, rather than inventing annual sales', () => {
    expect(itemsChart(stopped, true)).toMatchObject({
      kind: 'bar',
      period: stopped.title,
      source: 'MainSlsHist',
      asOf: 'September 2026',
      points: [
        { label: 'Product A', value: 376, display: '$376' },
        { label: 'Product B', value: 130, display: '$130' },
      ],
    });
  });

  it('does not substitute current sales for a missing historical amount', () => {
    const incomplete = structuredClone(stopped);
    incomplete.items[1].facts = [{ key: 'item_sales', label: 'Sales', value: 999, display: '$999' }];
    expect(itemsChart(incomplete, true)).toBeUndefined();
  });

  it('does not replace a request for stopped-product units with sales', () => {
    expect(itemsChart({ ...stopped, sort: 'units' }, true)).toBeUndefined();
  });

  it('supports the stopped-buying question followed by a spoken chart request', async () => {
    const p = pipeline();
    const first = await p.run('stopped', scope, 'What has Williams Collective stopped buying?', 'first', undefined, {});
    expect(first.outcome).toBe('answered');
    const next = await p.run('stopped', scope, 'Can you visualize that?', 'next', undefined, {});
    expect(next.answer?.chart?.kind).toBe('bar');
    expect(next.answer?.chart?.measure).toContain('purchase period');
  });
});
