import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksForDates, type Classification, type RevenueFocus } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the yearly columns are a trailing year to the layer date, so a question asking what period they cover gets those dates

describe('words asking what period a figure covers', () => {
  it('ask for the dates', () => {
    for (const q of [
      'What are the current 12-month sales for 10-8 EMERGENCY VEHICLE SERVICE (account 100463), and what period do those sales cover?',
      'what dates does that cover',
      'What time period is this?',
      'what timeframe are these figures',
    ])
      expect(asksForDates(q), q).toBe(true);
    for (const q of ['What were their sales last month?', 'what period should I look at', 'what dates work for a visit'])
      expect(asksForDates(q), q).toBe(false);
  });
});

function readsAsRevenueFacts(focus: RevenueFocus = 'headline'): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return {
        ...c,
        intent: 'revenue_facts',
        focus,
        recommendedTool: 'GetRevenueSummary',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    }
  })();
}

describe('the annual revenue summary', () => {
  it('says the dates its year covers when asked what period', async () => {
    const r = await pipeline({ llm: readsAsRevenueFacts() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'What are the current 12-month sales for Williams Collective, and what period do those sales cover?',
      randomUUID(),
    );
    expect(r.intent).toBe('revenue_facts');
    expect(r.answer?.written).toContain('Dates covered: 1 July 2024 to 30 June 2025.');
    expect(r.answer?.spoken).toContain('Dates covered: 1 July 2024 to 30 June 2025.');
    expect(r.outcome).toBe('answered');
  });

  it('leaves the dates out when the question does not ask for them', async () => {
    const llm = readsAsRevenueFacts();
    const p = pipeline({ llm });
    const asked = await p.run(
      randomUUID(),
      scopeFromToken('dana'),
      'What period do the sales for Williams Collective cover?',
      randomUUID(),
    );
    expect(asked.answer?.written).toContain('Dates covered:');
    const plain = await p.run(randomUUID(), scopeFromToken('dana'), 'What are the sales for Williams Collective?', randomUUID());
    expect(plain.answer?.written).not.toContain('Dates covered:');
  });
});

describe('twelve months written with a hyphen', () => {
  it('is the year, so a model reading it as a sales history still gets the annual figure rather than the quarters', async () => {
    const r = await pipeline({ llm: readsAsRevenueFacts('sales_history') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'What are the current 12-month sales for Williams Collective, and what period do those sales cover?',
      randomUUID(),
    );
    expect(r.answer?.written).toContain('over the last year');
    expect(r.answer?.written).not.toContain('quarter by quarter');
    expect(r.answer?.written).toContain('Dates covered: 1 July 2024 to 30 June 2025.');
  });
});

function asksBackOnTheDates(): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      if (asksForDates(req.text))
        return {
          ...c,
          intent: 'clarification_required',
          recommendedTool: null,
          requiresClarification: true,
          clarificationQuestion: 'Which period do you mean for those sales?',
          entities: { ...c.entities, customerName: req.text.includes('Acme') ? 'Acme' : null },
        };
      return {
        ...c,
        intent: 'revenue_facts',
        focus: 'headline',
        recommendedTool: 'GetRevenueSummary',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    }
  })();
}

describe('the period of the figures just given, asked as a follow-up', () => {
  it('reads them again with their dates when the router asks back which period', async () => {
    const p = pipeline({ llm: asksBackOnTheDates() });
    const session = randomUUID();
    const first = await p.run(session, scopeFromToken('dana'), 'What is the revenue for Williams Collective?', randomUUID());
    expect(first.intent).toBe('revenue_facts');
    expect(first.answer?.written).not.toContain('Dates covered:');
    const r = await p.run(session, scopeFromToken('dana'), 'What period do those sales cover?', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('revenue_facts');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    expect(r.answer?.written).toContain('Dates covered: 1 July 2024 to 30 June 2025.');
  });

  it('is not met as the same answer again when the router reads it as the figures', async () => {
    const p = pipeline({ llm: readsAsRevenueFacts() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What is the revenue for Williams Collective?', randomUUID());
    const r = await p.run(session, scopeFromToken('dana'), 'What period do those sales cover?', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('Dates covered: 1 July 2024 to 30 June 2025.');
  });

  it('still asks back when another account is named', async () => {
    const p = pipeline({ llm: asksBackOnTheDates() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What is the revenue for Williams Collective?', randomUUID());
    const r = await p.run(session, scopeFromToken('dana'), 'What period do the sales for Acme cover?', randomUUID());
    expect(r.resolvedCustomerName).not.toBe('Williams Collective');
    expect(r.answer?.written ?? '').not.toContain('Dates covered:');
  });
});
