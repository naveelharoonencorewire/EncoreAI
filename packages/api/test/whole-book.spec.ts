import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { matchPortfolioGroup } from '../src/data/portfolio-group';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

function call(args: RealtimeToolCallRequest['arguments']): RealtimeToolCallRequest {
  return { sessionId: 's', callId: 'c1', name: 'GetPortfolio', arguments: args };
}

describe('the questions asked across a whole book', () => {
  it('ranks the accounts that are falling rather than answering about one of them', async () => {
    const r = await pipeline().run('b1', scopeFromToken('dana'), 'where am I losing business', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetPortfolio');
    // the point of the whole thing: more than one account named in a single answer
    expect(r.answer?.written.split('\n').filter((l) => l.startsWith('- ')).length).toBeGreaterThan(1);
  });

  it('never names an account the rep does not hold', async () => {
    const r = await pipeline().run('b2', scopeFromToken('priya'), 'where am I losing business', 'c1');
    expect(r.answer?.written ?? '').not.toContain('Northwind');
  });

  it('answers what types of customer the book holds', async () => {
    const r = await pipeline().run('b3', scopeFromToken('dana'), 'what types of customer do I have', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.outcome).toBe('answered');
  });

  it('ranks the accounts inside a named product group', async () => {
    const r = await pipeline().run('b4', scopeFromToken('dana'), 'who are my largest customers in Lighting', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('Lighting');
  });

  it('says how many accounts buy the group, which the same question asks', async () => {
    const r = await pipeline().run('b6', scopeFromToken('dana'), 'who are my largest customers in Lighting', 'c1');
    expect(r.answer?.written).toMatch(/\d+ of your accounts buy Lighting/);
  });

  it('ranks the most popular items inside a named product group', async () => {
    // the possessive is what makes it a book question, without it the group could be a slice of the account already in play
    const r = await pipeline().run('b7', scopeFromToken('dana'), 'what are my most popular items in Lighting', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('most popular items in Lighting');
  });

  it('answers which accounts the rep is assigned', async () => {
    const r = await pipeline().run('b8', scopeFromToken('dana'), 'which customers am I assigned to', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toMatch(/You are assigned \d+ accounts/);
  });

  it('says it does not know the group rather than reporting the book holds none of it', async () => {
    const r = await pipeline().run('b5', scopeFromToken('dana'), 'who are my largest customers in Sprockets', 'c1');
    // the two read the same until they are split, and only one of them is a fact about their data
    expect(r.answer?.written).toContain("I don't know which product group you mean");
  });
});

describe('matching what a rep called a product group to what their data calls it', () => {
  const groups = [
    { name: 'Control', accounts: 67 },
    { name: 'Enclosures', accounts: 65 },
    { name: 'App Supply', accounts: 66 },
  ];

  it('matches the plural a rep speaks to the singular the column holds', () => {
    expect(matchPortfolioGroup(groups, 'controls')?.name).toBe('Control');
  });

  it('matches the singular a rep speaks to the plural the column holds', () => {
    expect(matchPortfolioGroup(groups, 'enclosure')?.name).toBe('Enclosures');
  });

  it('is not case or spacing sensitive', () => {
    expect(matchPortfolioGroup(groups, 'app  supply')?.name).toBe('App Supply');
  });

  it('returns nothing rather than the nearest thing when no group is close', () => {
    expect(matchPortfolioGroup(groups, 'sprockets')).toBeNull();
  });
});

describe('the whole-book questions on the voice path', () => {
  // not "I could not find that account", which is what resolving a customer before every tool gives a tool that names none
  it('answers a whole-book question that names no account at all', async () => {
    const { result } = await voice().executeToolCall(scopeFromToken('dana'), call({ view: 'declines' }), randomUUID());
    expect(result.outcome).toBe('answered');
    expect(result.refused).toBe(false);
    expect(result.figures.length).toBeGreaterThan(0);
  });

  // a browser can drop every argument but two, so a new one is checked end to end, beyond the place it is read
  it('honours a starting position sent as a string, which is how the model sends it', async () => {
    const { result } = await voice().executeToolCall(scopeFromToken('dana'), call({ view: 'assignments', startAt: '2' }), randomUUID());
    expect(result.outcome).toBe('answered');
    expect(result.figures.some((f) => f.includes('Hollis Partners'))).toBe(false);
    expect(result.spoken).toContain('Accounts 2 to');
  });

  it('carries the product group through to the spoken answer', async () => {
    const { result } = await voice().executeToolCall(
      scopeFromToken('dana'),
      call({ view: 'group_leaders', productName: 'lighting' }),
      randomUUID(),
    );
    expect(result.outcome).toBe('answered');
    expect(result.written).toContain('Lighting');
  });

  it('answers the popular items in a group on voice too', async () => {
    const { result } = await voice().executeToolCall(
      scopeFromToken('dana'),
      call({ view: 'group_items', productName: 'Lighting' }),
      randomUUID(),
    );
    expect(result.outcome).toBe('answered');
    expect(result.written).toContain('Lighting');
  });

  it('every figure it speaks was served, so the ledger can hold it to them', async () => {
    const { result } = await voice().executeToolCall(scopeFromToken('dana'), call({ view: 'opportunity' }), randomUUID());
    expect(result.figures.length).toBeGreaterThan(0);
    // a claim reads "Account Label: figure", and the figure after the colon is the part a rep would repeat out loud
    for (const claim of result.figures) {
      const shown = claim.slice(claim.lastIndexOf(': ') + 2);
      expect(result.written).toContain(shown);
    }
  });
});
