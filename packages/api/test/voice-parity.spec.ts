import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { CAUSE_NOT_IN_DATA, RESEARCH_OFF } from '@nudge/shared';
import type { PermissionScope, RealtimeToolCallRequest, RealtimeToolCallResult } from '@nudge/shared';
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
import { router } from './support/pipeline';

// every behaviour the typed path has, heard out loud, since the spoken executor runs none of the typed overrides

const scope = scopeFromToken('dana');

function voice(state = new ConversationStateStore()): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    state,
  );
}

async function say(
  svc: RealtimeService,
  name: string,
  args: RealtimeToolCallRequest['arguments'],
  session = 's1',
  as: PermissionScope = scope,
): Promise<RealtimeToolCallResult> {
  return (await svc.executeToolCall(as, { sessionId: session, callId: 'c', name, arguments: args }, randomUUID())).result;
}

describe('the period read out loud', () => {
  it('gives the margin when the margin was asked for', async () => {
    const r = await say(voice(), 'GetPeriodSales', {
      customerName: 'Williams Collective',
      period: 'last_quarter',
      heard: 'what was their margin last quarter',
    });
    expect(r.written).toMatch(/margin/i);
  });

  it('takes last quarter from the words over the window the model sent', async () => {
    const r = await say(voice(), 'GetPeriodSales', {
      customerName: 'Williams Collective',
      period: 'last_month',
      heard: 'what were their sales last quarter',
    });
    expect(r.written).toMatch(/quarter/i);
  });

  it('states the dates when they were asked for', async () => {
    const r = await say(voice(), 'GetPeriodSales', {
      customerName: 'Williams Collective',
      heard: 'what were their sales last month, give me the exact date range',
    });
    expect(r.written).toContain('Dates covered');
  });
});

describe('the whole book out loud', () => {
  it('reads who stopped buying from the words when the model sent the fallers', async () => {
    const holding: PermissionScope = { ...scope, unansweredCustIds: [184] };
    const r = await say(voice(), 'GetPortfolio', { view: 'declines', heard: 'which of my customers stopped buying' }, 's1', holding);
    // the fixture holds nobody quiet for the year, so the stopped list answers that every account bought, which is still not the fallers
    expect(r.written).toMatch(/no sales in the last 12 months|bought something in the last 12 months/);
    expect(r.written).not.toContain('falling');
  });

  it('lists the accounts buying one group and nothing in another', async () => {
    const r = await say(voice(), 'GetPortfolio', {
      view: 'group_leaders',
      productName: 'Lighting',
      heard: 'who is buying Lighting but not Plumbing Supplies',
    });
    expect(r.written).toContain('## your accounts buying Lighting and nothing in Plumbing Supplies');
  });

  it('reads "my top five accounts" as the largest, with the change beside each', async () => {
    const r = await say(voice(), 'GetPortfolio', { view: 'assignments', heard: 'what are my top five accounts' });
    expect(r.written).toContain('## your largest accounts by sales');
    expect(r.written).toContain('Year-over-year change in percent');
  });

  it('ranks the accounts selling less on more orders and says the dates', async () => {
    const r = await say(voice(), 'GetPortfolio', { view: 'declines', heard: 'which accounts are buying less but ordering more often' });
    expect(r.written).toContain('## accounts selling less on more orders');
    expect(r.written).toContain('Dates covered');
  });

  it('says the margins are behind a feed rather than that nobody grew at a lower margin', async () => {
    const noPricing: PermissionScope = { ...scope, allowedCategories: scope.allowedCategories.filter((c) => c !== 'Pricing') };
    const r = await say(
      voice(),
      'GetPortfolio',
      { view: 'margin_down', heard: 'which accounts grew sales at a lower margin' },
      's1',
      noPricing,
    );
    expect(r.spoken).toContain('Pricing feed');
  });

  it('answers the largest account on its own with its trend and the working', async () => {
    const r = await say(voice(), 'GetPortfolio', { view: 'largest', heard: 'for the largest account, what was the growth on the year' });
    expect(r.written).toMatch(/worked out/);
  });
});

describe('a list followed up out loud', () => {
  it('keeps only the ones down, then answers the second one about its year', async () => {
    const svc = voice();
    await say(svc, 'GetPortfolio', { view: 'largest', heard: 'who are my largest accounts' }, 'L');
    const down = await say(svc, 'GetPortfolio', { view: 'declines', heard: 'keep only the ones that declined' }, 'L');
    expect(down.written).toMatch(/down on last year|None of those/);
    const second = await say(svc, 'GetCustomerTrend', { heard: 'compare the second one to its previous year' }, 'L');
    expect(second.outcome).toBe('answered');
  });
});

describe('an account named out loud', () => {
  it('answers their own company as their company', async () => {
    const r = await say(voice(), 'GetRevenueSummary', {
      customerName: 'Demo Electric Supply',
      heard: 'what are demo electric supply sales',
    });
    expect(r.outcome).toBe('unsupported');
    expect(r.spoken).toMatch(/your own company/i);
  });

  it('takes a group named where an account was expected as the largest accounts in that group', async () => {
    const r = await say(voice(), 'GetRevenueSummary', { customerName: 'Lighting', heard: 'which account buys the most lighting' });
    expect(r.written).toContain('your largest accounts in Lighting');
  });

  it('asks again when the reply names none of the accounts offered', async () => {
    const state = new ConversationStateStore();
    const session = state.getOrCreate('C', scope);
    session.pendingClarification = {
      question: 'Which one, Williams Collective or Hollis Partners?',
      expecting: 'customer',
      candidates: ['Williams Collective', 'Hollis Partners'],
      originalText: 'how are they doing',
    };
    state.save(session);
    const r = await say(voice(state), 'GetRevenueSummary', { customerName: 'Williams Collective', heard: 'yeah that one I think' }, 'C');
    expect(r.outcome).toBe('clarify');
    const named = await say(voice(state), 'GetRevenueSummary', { customerName: 'Hollis Partners', heard: 'hollis partners' }, 'C');
    expect(named.outcome).toBe('answered');
  });

  it('asks which source for one of their accounts sent to the trade', async () => {
    const r = await say(voice(), 'AskAboutTheTrade', {
      subject: 'is williams collective any good',
      heard: 'is williams collective gud or nah',
    });
    expect(r.outcome).toBe('clarify');
    expect(r.spoken).toContain('Williams Collective is one of your accounts');
  });

  it('answers which competitor they went to from what they stopped buying', async () => {
    const r = await say(voice(), 'LookUpPublished', {
      subject: 'Williams Collective',
      heard: 'which competitor did williams collective switch to',
    });
    expect(r.spoken.startsWith(CAUSE_NOT_IN_DATA)).toBe(true);
  });

  it('checks a figure the rep says their data shows', async () => {
    const r = await say(voice(), 'GetCustomerTrend', {
      customerName: 'Williams Collective',
      heard: 'our data says williams collective bought $500 million last week',
    });
    expect(r.spoken).toContain("Their figures don't show $500 million");
  });
  it('answers a customer described by what they buy from the trade, whichever account tool the model reached for', async () => {
    // the model can send it to the product groups tool with no account, and a guard reading only the question misses it since that tool is never handed one
    const r = await say(voice(), 'GetCustomerProductGroups', {
      customerName: 'my customer',
      heard: 'My customer buys fixtures and occupancy sensors. What categories are they missing?',
    });
    expect(r.outcome).toBe('answered');
    expect(r.spoken).not.toMatch(/couldn't find that account/i);
  });

  it('answers how a kind of product sells from the trade rather than looking it up on one seller page', async () => {
    const r = await say(voice(), 'LookUpPublished', { subject: 'VFDs', needs: 'background', heard: 'How do I sell VFDs?' });
    expect(r.outcome).toBe('answered');
    expect(r.spoken).not.toBe(RESEARCH_OFF);
  });

  it('still looks up a named model however the question is put', async () => {
    const r = await say(voice(), 'LookUpPublished', { subject: 'Siemens Q120', heard: 'what does the Siemens Q120 do' });
    expect(r.spoken).toBe(RESEARCH_OFF);
  });

  it('hands the spoken model the day an item was last bought as a figure of its own', async () => {
    const r = await say(voice(), 'GetInvoiceOrSkuHistory', {
      customerName: 'Williams Collective',
      itemCode: '4325394',
      heard: 'when did they last buy item 4325394',
    });
    expect(r.figures[0]).toBe('Last bought: 15 Jun 2025');
  });

  it('ranks the last 7 days when the rep asked for 7 days, and says which days', async () => {
    const r = await say(voice(), 'GetPortfolio', { view: 'assignments', heard: 'which customer had the most sales in the last 7 days' });
    expect(r.spoken).toContain('is your largest in the last 7 days');
    expect(r.spoken).toContain('Dates covered: the last 7 days, 24 June 2025 to 30 June 2025');
  });

  it('carries the span on to the next few when asked for more', async () => {
    const state = new ConversationStateStore();
    await say(voice(state), 'GetPortfolio', { view: 'largest', heard: 'who sold the most in the last 3 weeks' }, 'W');
    const more = await say(voice(state), 'GetPortfolio', { view: 'largest', startAt: '2', heard: 'next few' }, 'W');
    expect(more.written).toContain('Sales in the last 3 weeks');
  });
});
