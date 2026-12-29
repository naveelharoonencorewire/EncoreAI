import { describe, expect, it } from 'vitest';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { ConversationStateStore } from '../src/conversation/state.store';
import { stateFromSaved, stateToSave } from '../src/conversation/saved-state';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { toClassification } from '../src/realtime/voice-turn';
import { pipeline } from './support/pipeline';

const scope = scopeFromToken('dana');
function hint(name: string, words: string, args: RealtimeToolCallRequest['arguments'] = {}) {
  return toClassification({ name, sessionId: 'phone', callId: 'call', arguments: args }, words)!;
}
class PalmAccounts extends MockDataProvider {
  override async listCustomers(ids: number[]) {
    return (await super.listCustomers(ids)).map((c) => (c.custId === 165 ? { ...c, name: 'PALMATIER ELECTRIC', aliases: [] } : c));
  }
}

describe('November 13 phone visual regressions', () => {
  it('charts the annual request after a confirmation and state restore, retaining the actual Yes in history', async () => {
    const state = new ConversationStateStore();
    const held = state.getOrCreate('annual-yes', scope);
    const question = 'What were Williams Collective sales over the last year?';
    held.pendingClarification = {
      expecting: 'customer',
      question: 'Did you mean Williams Collective?',
      candidates: ['Williams Collective (Government)'],
      originalText: question,
    };
    state.save(held);
    const answer = await pipeline({ state }).run('annual-yes', scope, 'Yes.', 'yes', undefined, {
      heard: 'Yes.',
      hint: hint('GetRevenueSummary', 'Yes.', { customerName: 'Williams Collective', focus: 'sales_history' }),
    });
    expect(answer.intent).toBe('revenue_facts');
    expect(answer.answer?.availableChart).toBeUndefined();
    expect(state.getOrCreate('annual-yes', scope).turnNotes?.at(-1)?.asked).toBe('Yes.');
    const restored = new ConversationStateStore();
    restored.save(stateFromSaved(stateToSave(state.getOrCreate('annual-yes', scope)), 'restored', scope)!);
    const words = 'Is this something you can show me as a visual?';
    const chart = await pipeline({ state: restored }).run('restored', scope, words, 'chart', undefined, { heard: words });
    expect(chart.resolvedCustId).toBe(1);
    expect(chart.answer?.chart?.points, JSON.stringify(chart)).toHaveLength(12);
  });

  it.each(["Palmeteer's electric", 'Palmeteer’s electric'])(
    'resolves a possessive spoken account without using a different model account: %s',
    async (name) => {
      const p = pipeline({ data: new PalmAccounts() });
      const words = `Show ${name} sales over the last year, month by month, as a chart`;
      const result = await p.run('possessive', scope, words, 'chart', undefined, {
        heard: words,
        hint: hint('GetWhispersByCategory', words, { customerName: 'Williams Collective', category: 'Monthly' }),
      });
      expect(result.resolvedCustId, JSON.stringify(result)).toBe(165);
      expect(result.answer?.chart?.points).toHaveLength(12);
    },
  );

  it.each(["It's the same account as before, Palmadier.", "It's the same account as before Palmadier."])(
    'confirms a same-account correction without relying on transcript punctuation: %s',
    async (words) => {
      const p = pipeline({ data: new PalmAccounts() });
      const original = 'Show monthly sales for account number 9999 over the last twelve months as a chart';
      await p.run('same', scope, original, 'missing', undefined, {
        heard: original,
        hint: hint('GetWhispersByCategory', original, { customerName: '9999', category: 'Monthly' }),
      });
      const offered = await p.run('same', scope, words, 'correct', undefined, { heard: words });
      expect(offered.outcome).toBe('clarify');
      expect(offered.clarificationOptions.join(' ')).toContain('PALMATIER ELECTRIC');
      const result = await p.run('same', scope, 'Yes.', 'yes', undefined, { heard: 'Yes.' });
      expect(result.resolvedCustId).toBe(165);
      expect(result.answer?.chart?.points).toHaveLength(12);
    },
  );

  it('does not settle a same-account correction when the name has two permitted matches', async () => {
    class Ambiguous extends PalmAccounts {
      override async listCustomers(ids: number[]) {
        return (await super.listCustomers(ids)).map((c) => (c.custId === 1 ? { ...c, name: 'PALMATIER SUPPLY', aliases: [] } : c));
      }
    }
    const p = pipeline({ data: new Ambiguous() });
    const original = 'Show monthly sales for account number 9999 as a chart';
    await p.run('ambiguous', scope, original, 'first', undefined, { heard: original });
    const words = "It's the same account as before, Palmadier.";
    const r = await p.run('ambiguous', scope, words, 'correct', undefined, { heard: words });
    expect(r.outcome).toBe('clarify');
    expect(r.answer?.chart).toBeUndefined();
    expect(r.clarificationOptions).toHaveLength(2);
  });

  it.each(['GetPeriodSales', 'GetWhispersByCategory'])('serves the explicit margin view when voice routing chose %s', async (name) => {
    const p = pipeline();
    await p.run('margin', scope, 'Show monthly sales for Williams Collective', 'first');
    const words = "Let's start the one with margin, please.";
    const result = await p.run('margin', scope, words, 'margin', undefined, {
      heard: words,
      hint: hint(name, words, { customerName: 'Williams Collective', category: 'Monthly', period: 'last_month' }),
    });
    expect(result.intent).toBe('revenue_facts');
    expect(result.tool).toBe('GetRevenueSummary');
    expect(result.answer?.written).toMatch(/margin/i);
    expect(result.answer?.written).not.toContain('Sales in the last month');
    const chart = await p.run('margin', scope, 'Visualize that for me', 'chart', undefined, {});
    expect(chart.outcome).toBe('unsupported');
    expect(chart.answer?.chart).toBeUndefined();
  });

  it('retains the Pricing feed restriction when routing a margin follow-up', async () => {
    const words = "Let's start the one with margin, please.";
    const result = await pipeline().run('restricted', scopeFromToken('priya'), words, 'margin', undefined, {
      heard: words,
      hint: hint('GetPeriodSales', words, { customerName: 'Williams Collective', period: 'last_month' }),
    });
    expect(result.answer?.written).not.toMatch(/\d[\d,.]*%/);
    expect(result.answer?.factualClaims).toEqual([]);
  });

  it.each(['Unrecognized account', 'Singleton Company'])(
    'keeps a bare margin follow-up on the current account despite the model naming %s',
    async (customerName) => {
      const p = pipeline();
      await p.run('current-margin', scope, 'Show monthly sales for Williams Collective', 'first');
      const words = "Let's start the one with margin, please.";
      const result = await p.run('current-margin', scope, words, 'margin', undefined, {
        heard: words,
        hint: hint('GetRevenueSummary', words, { customerName, focus: 'margin' }),
      });
      expect(result.resolvedCustId).toBe(1);
      expect(result.tool).toBe('GetRevenueSummary');
    },
  );

  it('honors a newly named account in a margin view request', async () => {
    const p = pipeline();
    await p.run('new-margin', scope, 'Show monthly sales for Williams Collective', 'first');
    const words = "Let's start the one with margin for Singleton Company.";
    const result = await p.run('new-margin', scope, words, 'margin', undefined, {
      heard: words,
      hint: hint('GetRevenueSummary', words, { customerName: 'Singleton Company', focus: 'margin' }),
    });
    expect(result.resolvedCustId).toBe(184);
  });

  it('does not replace an unresolved account request with the old active account', async () => {
    const p = pipeline();
    await p.run('pending-margin', scope, 'Show monthly sales for Williams Collective', 'first');
    const missing = 'Show monthly sales for account number 9999';
    await p.run('pending-margin', scope, missing, 'missing', undefined, { heard: missing });
    const words = "Let's start the one with margin, please.";
    const result = await p.run('pending-margin', scope, words, 'margin', undefined, {
      heard: words,
      hint: hint('GetRevenueSummary', words, { customerName: '9999', focus: 'margin' }),
    });
    expect(result.resolvedCustId).toBeNull();
    expect(result.outcome).toBe('not_found');
  });

  it('shows a six-month flat-zero series with the original dates, displays and source', async () => {
    class Zeros extends MockDataProvider {
      override async getMonthlySales(id: number) {
        const row = await super.getMonthlySales(id);
        return row && { ...row, sales: row.sales.map(() => 0), costs: row.costs.map(() => 0) };
      }
    }
    const words = 'Show monthly sales for Williams Collective over the last six months as a chart';
    const result = await pipeline({ data: new Zeros() }).run('zeros', scope, words, 'zero', undefined, { heard: words });
    expect(result.outcome).toBe('answered');
    expect(result.answer?.chart?.points).toHaveLength(6);
    expect(result.answer?.chart?.points.every((p) => p.value === 0 && p.display === '$0')).toBe(true);
    expect(result.answer?.chart).toMatchObject({
      unit: 'money',
      period: 'January 2025 to June 2025',
      source: expect.stringContaining('ledger'),
    });
  });
});
