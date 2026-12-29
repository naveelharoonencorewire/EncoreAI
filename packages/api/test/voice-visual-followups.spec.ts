import { describe, expect, it } from 'vitest';
import { acceptsFollowUp, asksMonthByMonth, correctedName, pickByLabel } from '@nudge/shared';
import type { AccountMetrics } from '@nudge/shared';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { monthByMonthAnswer } from '../src/answer/figures-answer';
import { ValidationService } from '../src/validation/validation.service';
import { chartRequest } from '../src/pipeline/chart-request';
import { ConversationStateStore } from '../src/conversation/state.store';
import { toClassification } from '../src/realtime/voice-turn';
import { pipeline } from './support/pipeline';

const scope = scopeFromToken('dana');
class InitialAccounts extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) => ({
      ...c,
      ...(c.custId === 165 ? { name: 'Q R Z INC', aliases: [] } : c.custId === 1 ? { name: 'OTHER INCORPORATED', aliases: [] } : {}),
    }));
  }
}

describe('spoken account and visual follow-ups', () => {
  it.each(['Yes, but show last month instead.', 'Yes, for another account.', 'I would like monthly sales for Williams Collective'])(
    'does not mistake a new question for a visual acceptance: %s',
    (words) => expect(acceptsFollowUp(words)).toBe(false),
  );

  it('reads it was for as an account correction', () => {
    expect(correctedName('It was for Williams Collective.')).toBe('Williams Collective');
    expect(correctedName('Sorry, it was actually for Williams Collective.')).toBe('Williams Collective');
  });

  it.each(['It was for Williams Collective.', 'Williams Collective'])(
    'keeps the twelve-month chart request when correcting an account that was not found: %s',
    async (words) => {
      const p = pipeline();
      const question = 'Show monthly sales for account 999999 over the last 12 months as a chart';
      const hint = toClassification(
        { name: 'GetPeriodSales', sessionId: 'missing-chart', callId: 'first', arguments: { customerName: '999999' } },
        question,
      )!;
      const first = await p.run('missing-chart', scope, question, 'first', undefined, { heard: question, hint });
      expect(first.outcome).toBe('not_found');
      const correctionHint = toClassification(
        {
          name: 'GetWhispersByCategory',
          sessionId: 'missing-chart',
          callId: 'correct',
          arguments: { customerName: 'Williams Collective', category: 'Monthly' },
        },
        words,
      )!;
      const next = await p.run('missing-chart', scope, words, 'correct', undefined, { heard: words, hint: correctionHint });
      expect(next.resolvedCustId).toBe(1);
      expect(next.answer?.chart?.points, JSON.stringify(next)).toHaveLength(12);
      expect(next.answer?.chart).toMatchObject({ period: 'July 2024 to June 2025', unit: 'money' });
    },
  );

  it('does not carry the pending chart or period into a new question', async () => {
    const state = new ConversationStateStore();
    const held = state.getOrCreate('new-question', scope);
    held.pendingClarification = {
      expecting: 'customer',
      question: "I couldn't find that account in your access.",
      originalText: 'Show monthly sales for account 999999 over the last 12 months as a chart',
    };
    state.save(held);
    const result = await pipeline({ state }).run('new-question', scope, 'Show last month sales for Williams Collective', 'next');
    expect(result.resolvedCustId).toBe(1);
    expect(result.answer?.chart).toBeUndefined();
    expect(result.answer?.written).toContain('last month');
  });

  it('does not attach a named chart question to another account lookup', async () => {
    const p = pipeline();
    await p.run('new-chart', scope, 'Show monthly sales for account 999999', 'missing', undefined, {});
    const words = 'Show monthly sales for Williams Collective over the last 6 months as a chart';
    const result = await p.run('new-chart', scope, words, 'new', undefined, { heard: words });
    expect(result.resolvedCustId).toBe(1);
    expect(result.answer?.chart?.points).toHaveLength(6);
  });

  it.each(['The contractor one please', 'I want the contractor one', 'I mean the contractor one please'])(
    'keeps deliberate type selections working: %s',
    (words) => expect(pickByLabel(words, ['Account A (Contractor)', 'Account B (Retail)'])).toBe('Account A (Contractor)'),
  );

  it('does not treat an incidental type in a rejected choice as selecting it', () => {
    expect(pickByLabel("None of those. I want QRZ Incorporated. They're a contractor.", ['Account A (Contractor)'])).toBeNull();
  });
  it.each(['QRZ Incorporated', 'Q R Z Incorporated', 'QRZ Inc.'])('matches initials and the corporate suffix: %s', async (name) => {
    const resolver = new EntityResolutionService(new InitialAccounts(), new CacheService());
    expect((await resolver.resolve(name, scope, 'voice')).customer?.custId).toBe(165);
  });

  it('uses an explicitly named account ahead of an unrelated voice tool argument', async () => {
    const words = 'What were sales for QRZ Incorporated over the last year?';
    const hint = toClassification(
      { name: 'GetRevenueSummary', sessionId: 'name', callId: 'test', arguments: { customerName: 'OTHER INCORPORATED' } },
      words,
    )!;
    const result = await pipeline({ data: new InitialAccounts() }).run('name', scope, words, 'name', undefined, { heard: words, hint });
    expect(result.resolvedCustId, JSON.stringify(result)).toBe(165);
  });

  it('does not replace an uncertain spoken company with the unrelated company named by the model', async () => {
    const words = 'What were sales for QRAM Incorporated over the last year?';
    const hint = toClassification(
      { name: 'GetRevenueSummary', sessionId: 'uncertain', callId: 'test', arguments: { customerName: 'OTHER INCORPORATED' } },
      words,
    )!;
    const result = await pipeline({ data: new InitialAccounts() }).run('uncertain', scope, words, 'uncertain', undefined, {
      heard: words,
      hint,
    });
    expect(result.resolvedCustId).not.toBe(1);
    expect(result.clarificationOptions.join(' '), JSON.stringify(result)).not.toContain('OTHER INCORPORATED');
  });

  it('asks when corporate spelling variants name two permitted accounts', async () => {
    class Duplicates extends InitialAccounts {
      override async listCustomers(ids: number[]) {
        return (await super.listCustomers(ids)).map((c) => (c.custId === 1 ? { ...c, name: 'QRZ Incorporated' } : c));
      }
    }
    const resolver = new EntityResolutionService(new Duplicates(), new CacheService());
    expect((await resolver.resolve('Q R Z Incorporated', scope, 'voice')).status).toBe('ambiguous');
  });

  it('keeps a correction on the named account even when the classifier selects a rejected account', async () => {
    const state = new ConversationStateStore();
    const held = state.getOrCreate('correct', scope);
    held.pendingClarification = {
      expecting: 'customer',
      question: 'Which account?',
      candidates: ['OTHER INCORPORATED (Contractor)'],
      originalText: 'Show monthly sales over the last 12 months',
    };
    state.save(held);
    const p = pipeline({ data: new InitialAccounts(), state });
    const words = "None of those. I want QRZ Incorporated. They're a contractor.";
    const hint = toClassification(
      {
        name: 'GetPeriodSales',
        sessionId: 'correct',
        callId: 'test',
        arguments: { customerName: 'OTHER INCORPORATED', period: 'last_month' },
      },
      words,
    )!;
    const result = await p.run('correct', scope, words, 'correct', undefined, { heard: words, hint });
    expect(result.resolvedCustId).toBe(165);
    expect(result.answer?.availableChart?.points, JSON.stringify(result)).toHaveLength(12);
  });

  it.each([
    'Can you visualize those sales for me?',
    'But give it to me in visual.',
    'Visualize that for me',
    'Show me a visual!!',
    'Is this something you can show me as a visual?',
    "I don't see the visual. Can you try again, please?",
    "I'm asking you to show me the chart visual.",
  ])('reuses the preceding figures: %s', async (words) => {
    expect(chartRequest(words)).toMatchObject({ requested: true, followUp: true });
    const p = pipeline();
    const first = await p.run('follow', scope, 'Show monthly sales for Williams Collective', 'first', undefined, {});
    const next = await p.run('follow', scope, words, 'next', undefined, {});
    expect(next.answer?.chart).toEqual(first.answer?.availableChart);
    expect(next.tool).toBeNull();
  });

  it('still routes a named sales chart as a new question', () => {
    expect(chartRequest('Visualize sales for Hollis Partners')).toMatchObject({ requested: true, followUp: false });
    expect(chartRequest('Is this something you can show me as a visual for Hollis Partners?')).toMatchObject({
      requested: true,
      followUp: false,
    });
  });

  it('fetches the monthly series when the natural visual follow-up answers an annual sales total', async () => {
    const p = pipeline();
    const words = 'What were Williams Collective sales over the last year?';
    const hint = toClassification(
      {
        name: 'GetRevenueSummary',
        sessionId: 'annual',
        callId: 'first',
        arguments: { customerName: 'Williams Collective' },
      },
      words,
    )!;
    const first = await p.run('annual', scope, words, 'first', undefined, { heard: words, hint });
    expect(first.intent).toBe('revenue_facts');
    expect(first.answer?.availableChart).toBeUndefined();
    const result = await p.run('annual', scope, 'Is this something you can show me as a visual?', 'next', undefined, {});
    expect(result.resolvedCustId).toBe(1);
    expect(result.answer?.chart?.points).toHaveLength(12);
  });

  it('reads each of those months as a monthly series rather than an annual rollup', async () => {
    const words = 'I want to know what sales were for each of those months in the last year.';
    expect(asksMonthByMonth(words)).toBe(true);
    const p = pipeline();
    await p.run('months', scope, 'Show monthly sales for Williams Collective', 'first', undefined, {});
    const hint = toClassification(
      { name: 'GetPeriodSales', sessionId: 'months', callId: 'test', arguments: { customerName: 'Williams Collective' } },
      words,
    )!;
    const result = await p.run('months', scope, words, 'next', undefined, { heard: words, hint });
    expect(result.answer?.availableChart?.points, JSON.stringify(result)).toHaveLength(12);
  });
});

describe('sparse monthly speech', () => {
  function months(values: (number | null)[]): AccountMetrics {
    const names = ['July', 'August', 'September', 'October', 'November'];
    return {
      customer: { custId: 165, name: 'Q R Z INC', customerType: null },
      source: 'Ledger',
      asOf: 'October 2026',
      partial: false,
      covers: `July 2026 to ${names[values.length - 1]} 2026`,
      facts: values.map((value, i) => ({
        key: `month_sales_${values.length - 1 - i}`,
        label: `Sales in ${names[i]} 2026`,
        value,
        display: value === null ? 'Unavailable' : `$${value.toLocaleString('en-US')}`,
      })),
    };
  }
  it.each([
    [0, 1222, 0],
    [0, 0, 0],
    [0, 100, 0, 200, 0],
  ])('summarizes zero months without losing the written facts: %j', (...values) => {
    const group = months(values);
    const answer = monthByMonthAnswer(group);
    expect(answer.spoken).toContain(group.covers);
    expect(answer.spoken.match(/\$0/g)).toHaveLength(1);
    if (values.includes(1222)) expect(answer.spoken).toContain('August 2026 $1,222');
    if (values.includes(200)) expect(answer.spoken).toContain('October 2026 $200');
    for (const fact of group.facts) expect(answer.written).toContain(`${fact.label}: ${fact.display}`);
    expect(new ValidationService().validateMetrics(answer, group).ok).toBe(true);
    expect(answer.heldBack).toBeUndefined();
  });
  it('does not describe a missing month as zero', () => {
    const answer = monthByMonthAnswer(months([0, null, 0]));
    expect(answer.spoken).not.toMatch(/all|other reported months|throughout/i);
  });
});
