import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord, PortfolioRow } from '../src/data/data-provider';
import { CacheService } from '../src/cache/cache.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { RealtimeService, withoutCutEnds } from '../src/realtime/realtime.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a name their data cut short can end in a bracket or a hyphen, which is never said, while the page keeps the name as stored

describe('a cut name said aloud', () => {
  it('drops a bracket that never closes and a hyphen left at the end of a name', () => {
    expect(withoutCutEnds('HATZEL AND BUEHLER ( is your largest account.')).toBe('HATZEL AND BUEHLER is your largest account.');
    expect(withoutCutEnds('HATZEL AND BUEHLER - is your largest account.')).toBe('HATZEL AND BUEHLER is your largest account.');
    expect(withoutCutEnds('Your top two are HATZEL AND BUEHLER -, then ACME (.')).toBe('Your top two are HATZEL AND BUEHLER, then ACME.');
    expect(withoutCutEnds('Then SCHULER-HAAS ELECTRI down $841,978 and HATZEL AND BUEHLER - down $771,899.')).toBe(
      'Then SCHULER-HAAS ELECTRI down $841,978 and HATZEL AND BUEHLER down $771,899.',
    );
    expect(
      withoutCutEnds(
        'Which one - HATZEL AND BUEHLER ( (CONTRACTOR, account 4895) or HATZEL AND BUEHLER - (CONTRACTOR, account 190915) or HATZEL AND BUEHLER- (CONTRACTOR, account 176861)?',
      ),
    ).toBe(
      'Which one - HATZEL AND BUEHLER (CONTRACTOR, account 4895) or HATZEL AND BUEHLER (CONTRACTOR, account 190915) or HATZEL AND BUEHLER (CONTRACTOR, account 176861)?',
    );
  });

  it('leaves brackets that close, hyphens inside a word and a hyphen between two parts alone', () => {
    for (const line of [
      'Sales are down $689,118 (37%) on last year.',
      'Year-over-year change -$689,118.',
      'THE WHITING-TURNER C is next, then SCHULER-HAAS ELECTRI.',
      'Which one - HATZEL AND BUEHLER (CONTRACTOR, account 4895)?',
      'Account 209245-03 bought less, and growth - and that matters - slowed.',
      'Ask me about ( say ) anything.',
    ])
      expect(withoutCutEnds(line)).toBe(line);
  });

  it('says the largest accounts without the cut end, and keeps the stored name on the page', async () => {
    const cut = (name: string, i: number): string => `${name.toUpperCase()} ${i % 2 === 0 ? '(' : '-'}`;
    class CutNames extends MockDataProvider {
      override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
        return (await super.listCustomers(ids)).map((c, i) => ({ ...c, name: cut(c.name, i), aliases: [] }));
      }

      override async getPortfolio(...a: Parameters<MockDataProvider['getPortfolio']>): Promise<PortfolioRow[]> {
        return (await super.getPortfolio(...a)).map((r, i) => ({ ...r, name: cut(r.name, i) }));
      }
    }
    const data = new CutNames();
    const cache = new CacheService();
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
      new NoResearchProvider(),
      new NoopResearchFindingsWriter(),
      new ConversationStateStore(),
    );
    const scope = scopeFromToken('dana');
    const heard = 'Who are my biggest customers?';
    svc.noteUtterance(scope, 'v1', 'user', heard);
    const { result } = await svc.executeToolCall(
      scope,
      { sessionId: 'v1', callId: 'c1', name: 'GetPortfolio', arguments: { view: 'largest', heard } },
      randomUUID(),
    );
    expect(result.written).toMatch(/[A-Z] [(-]/);
    // the name stored in capitals is said as words, which GPT Live would otherwise spell out
    expect(result.spoken).toContain('Hollis Partners is your largest');
    expect(result.spoken).not.toMatch(/[A-Z] ?[(-](?=[\s,.;:?!]|$)/);
  });
});
