import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, RealtimeToolCallRequest } from '@nudge/shared';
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
import { pipeline, router } from './support/pipeline';

// the largest quarter asked before the account was named is read from the calendar quarters, not the rollup's own largest quarter

const scope = scopeFromToken('dana');
const ASKED = 'What was my largest quarterly sales for this account? How consistent are their purchases by quarter?';
const QUARTERS = 'Largest quarter, April to June 2025';

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    new ConversationStateStore(),
  );
}

async function call(svc: RealtimeService, args: RealtimeToolCallRequest['arguments']) {
  return (
    await svc.executeToolCall(scope, { sessionId: 's1', callId: randomUUID(), name: 'GetRevenueSummary', arguments: args }, randomUUID())
  ).result;
}

describe('the largest quarter, the account named after it was asked back', () => {
  it('reads the quarters out loud when the name comes after the spoken model asked for one', async () => {
    const svc = voice();
    svc.noteUtterance(scope, 's1', 'user', ASKED);
    expect(svc.noteUtterance(scope, 's1', 'assistant', 'Which account do you mean?')).toBe(true);
    svc.noteUtterance(scope, 's1', 'user', 'Williams Collective.');
    const r = await call(svc, { customerName: 'Williams Collective', focus: 'sales_history', heard: 'Williams Collective.' });
    expect(r.written).toContain(QUARTERS);
    expect(r.written).not.toContain('Quarterly sales variation');
  });

  it('reads the calendar quarters for a sales history with no quarter asked about', async () => {
    const r = await call(voice(), { customerName: 'Williams Collective', focus: 'sales_history', heard: 'Williams Collective.' });
    expect(r.written).toContain(QUARTERS);
    expect(r.written).not.toContain('Quarterly sales variation');
    expect(r.written).not.toMatch(/Largest quarter:/);
  });

  // the classifier reads a plain year's sales as a sales history too, and a year asked for is the annual figure, not two years of quarters
  it('answers the year asked for in a sales history with the annual figure, not the quarters', async () => {
    for (const heard of ["What were Williams Collective's sales over the last year?", 'Williams Collective sales for the last 12 months']) {
      const r = await call(voice(), { customerName: 'Williams Collective', focus: 'sales_history', heard });
      expect(r.written).toContain('Annual sales');
      expect(r.written).not.toContain(QUARTERS);
    }
  });

  it('leaves a revenue summary with another focus to the summary', async () => {
    const r = await call(voice(), { customerName: 'Williams Collective', focus: 'headline', heard: 'Williams Collective.' });
    expect(r.written).not.toContain(QUARTERS);
    expect(r.written).toContain('Annual sales');
  });
});

describe('the largest quarter typed before any account is named', () => {
  // the live classifier reads a quarters question with no account named as the trade
  class ReadsTheTrade extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      if (!/quarter/i.test(req.text)) return c;
      return { ...c, intent: 'industry_knowledge', requiresClarification: false, entities: { ...c.entities, customerName: null } };
    }
  }

  it('asks which account rather than answering from the trade, then reads the quarters', async () => {
    const p = pipeline({ classifierLlm: new ReadsTheTrade() });
    const asked = await p.run('q1', scope, ASKED, 'c1');
    expect(asked.intent).not.toBe('industry_knowledge');
    expect(asked.outcome).toBe('clarify');
    const named = await p.run('q1', scope, 'Williams Collective', 'c2');
    expect(named.tool).toBe('GetPeriodSales');
    expect(named.answer?.written).toContain(QUARTERS);
  });

  it('answers a year asked before the account was named with the annual figure, though it reads as a sales history', async () => {
    class ReadsAHistory extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        if (!/sales/i.test(req.text)) return c;
        return {
          ...c,
          intent: 'revenue_facts',
          focus: 'sales_history',
          requiresClarification: false,
          missingRequiredFields: [],
        } as Classification;
      }
    }
    const p = pipeline({ classifierLlm: new ReadsAHistory() });
    expect((await p.run('q3', scope, 'What were my sales over the last year?', 'c1')).outcome).toBe('clarify');
    const named = await p.run('q3', scope, 'Williams Collective', 'c2');
    expect(named.answer?.written).toContain('Annual sales');
    expect(named.answer?.written).not.toContain(QUARTERS);
  });

  it('leaves a quarters question about no account of theirs to the trade', async () => {
    const r = await pipeline({ classifierLlm: new ReadsTheTrade() }).run(
      'q2',
      scope,
      'Why do distributors see sales swing quarter by quarter?',
      'c1',
    );
    expect(r.intent).toBe('industry_knowledge');
  });
});
