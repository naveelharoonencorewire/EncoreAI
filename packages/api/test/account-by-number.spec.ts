import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { accountNumberGiven, accountNumberSaid, numberAskedAbout } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a rep can give an account by its number, and a number is never a company to research on the web

const scope = scopeFromToken('dana');

describe('an account number in the words', () => {
  it('is read from a name that is only the number', () => {
    expect(accountNumberGiven('311807-01')).toBe('311807-01');
    expect(accountNumberGiven('customer id 10284')).toBe('10284');
    expect(accountNumberGiven('#10284')).toBe('10284');
    expect(accountNumberGiven('Williams Collective')).toBeNull();
    expect(accountNumberGiven('Customer 1st Supply')).toBeNull();
  });

  it('is read from a question only where a word names it as an account', () => {
    expect(accountNumberSaid('give me insights for customer with id 10284')).toBe('10284');
    expect(accountNumberSaid('brief me on account #311807-01')).toBe('311807-01');
    expect(accountNumberSaid('what were the last 3 months sales for this customer')).toBeNull();
    expect(accountNumberSaid('who are my top 5 customers')).toBeNull();
  });
});

describe('the resolver given a number', () => {
  const resolver = (): EntityResolutionService => new EntityResolutionService(new MockDataProvider(), new CacheService());

  it('finds the account with that number', async () => {
    expect((await resolver().resolve('311807-01', scope)).customer?.custId).toBe(165);
    expect((await resolver().resolve('customer id 209245-03', scope)).customer?.custId).toBe(1);
  });

  it('finds the account with that internal id when no account number matches', async () => {
    expect((await resolver().resolve('184', scope)).customer?.name).toBe('Singleton Company');
    expect((await resolver().resolve('customer id 184', scope)).customer?.name).toBe('Singleton Company');
  });

  it('finds nothing for a number none of their accounts has', async () => {
    expect((await resolver().resolve('999999', scope)).status).toBe('none');
  });
});

// the model reads "customer with id N" as naming nobody, or as naming the number itself
class Names extends FakeLlmProvider {
  constructor(private readonly named: (text: string) => string | null) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'customer_briefing',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: this.named(req.text) },
    };
  }
}

describe('a briefing asked for by account number', () => {
  it.each([false, true])('uses the recognized number ahead of a different model account (voice %s)', async (voice) => {
    const words = 'give me insights for account number 311807-01';
    const r = await pipeline({ llm: new Names(() => '209245-03') }).run(
      randomUUID(),
      scope,
      words,
      'number',
      undefined,
      voice ? { heard: words } : undefined,
    );
    expect(r.resolvedCustId).toBe(165);
  });

  it('does not fall back to the model account when the recognized number is missing', async () => {
    const words = 'give me insights for account number 9999';
    const r = await pipeline({ llm: new Names(() => '209245-03') }).run(randomUUID(), scope, words, 'missing', undefined, { heard: words });
    expect(r.outcome).toBe('not_found');
    expect(r.resolvedCustId).toBeNull();
    expect(r.answer?.written).toBe("I couldn't find an account numbered 9999 in your access.");
  });

  it('does not infer a recognized number from the model copy alone', async () => {
    const r = await pipeline({ llm: new Names(() => '209245-03') }).run(
      randomUUID(),
      scope,
      'give me insights for account number 311807-01',
      'unheard',
      undefined,
      {},
    );
    expect(r.resolvedCustId).toBe(1);
  });

  it('keeps the recognized number within the signed account scope', async () => {
    const words = 'give me insights for account number 311807-01';
    const r = await pipeline({ llm: new Names(() => '209245-03') }).run(
      randomUUID(),
      { ...scope, custIds: [1] },
      words,
      'narrow',
      undefined,
      { heard: words },
    );
    expect(r.outcome).toBe('not_found');
    expect(r.resolvedCustId).toBeNull();
    expect(r.answer?.written).toBe("I couldn't find an account numbered 311807-01 in your access.");
  });

  it('briefs that account when the model names nobody', async () => {
    const r = await pipeline({ llm: new Names(() => null) }).run(
      randomUUID(),
      scope,
      'give me insights for customer with id 311807-01',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(165);
  });

  it('briefs that account when the model names the number', async () => {
    const r = await pipeline({ llm: new Names((t) => (/\d/.test(t) ? '311807-01' : null)) }).run(
      randomUUID(),
      scope,
      'give me insights for customer with id 311807-01',
      'c2',
    );
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(165);
  });

  it('never researches a number none of their accounts has as a company', async () => {
    const r = await pipeline({ llm: new Names((t) => (/\d/.test(t) ? '999999' : null)) }).run(
      randomUUID(),
      scope,
      'give me insights for customer with id 999999',
      'c3',
    );
    expect(r.outcome).toBe('not_found');
    expect(r.answer?.written).toBe("I couldn't find an account numbered 999999 in your access.");
  });

  it('reports the recognized number missing when the model names nobody', async () => {
    const r = await pipeline({ llm: new Names(() => null) }).run(randomUUID(), scope, 'give me insights for customer with id 999999', 'c4');
    expect(r.outcome).toBe('not_found');
    expect(r.answer?.written).toBe("I couldn't find an account numbered 999999 in your access.");
    expect(r.answer?.written ?? '').not.toMatch(/published pages/);
  });
});

// the model reads a number with no word naming it as an account as a product or a company to look up
class LooksItUp extends FakeLlmProvider {
  constructor(private readonly intent: 'research' | 'industry_knowledge') {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: this.intent,
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: null },
    };
  }
}

describe('a number that is the whole subject of a question', () => {
  it('is read after about, on, for, of or with, but not as a year, a product or one of two numbers', () => {
    expect(numberAskedAbout('tell me about 10046')).toBe('10046');
    expect(numberAskedAbout('give me insights on 191209')).toBe('191209');
    expect(numberAskedAbout('Tell me about 311807-01?')).toBe('311807-01');
    expect(numberAskedAbout('what is going on with 10046')).toBe('10046');
    expect(numberAskedAbout('tell me about 2025')).toBeNull();
    expect(numberAskedAbout('tell me about item 10046')).toBeNull();
    expect(numberAskedAbout('compare 10046 and 10179')).toBeNull();
    expect(numberAskedAbout('give me news on 10046 in 2025')).toBeNull();
    expect(numberAskedAbout('tell me about 3M')).toBeNull();
  });

  it('is found among their accounts by account number, then by the internal id', async () => {
    const resolver = new EntityResolutionService(new MockDataProvider(), new CacheService());
    expect((await resolver.accountNumbered('311807-01', scope))?.custId).toBe(165);
    expect((await resolver.accountNumbered('184', scope))?.name).toBe('Singleton Company');
    expect(await resolver.accountNumbered('999999', scope)).toBeNull();
  });

  it('briefs the account with that number when the model would answer it from the trade', async () => {
    const r = await pipeline({ llm: new LooksItUp('industry_knowledge') }).run(randomUUID(), scope, 'tell me about 311807-01', 'c5');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(165);
  });

  it('briefs the account with that internal id when the model would look it up on the web', async () => {
    const r = await pipeline({ llm: new LooksItUp('research') }).run(randomUUID(), scope, 'give me insights on 184', 'c6');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(184);
  });

  it('briefs the account with that internal id when the model files the number as the account', async () => {
    const r = await pipeline({ llm: new Names((t) => (/\d/.test(t) ? '184' : null)) }).run(
      randomUUID(),
      scope,
      'give me insights on 184',
      'c8',
    );
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(184);
  });

  it('leaves a number none of their accounts has to the trade', async () => {
    const r = await pipeline({ llm: new LooksItUp('industry_knowledge') }).run(randomUUID(), scope, 'tell me about 999999', 'c7');
    expect(r.resolvedCustId ?? null).toBeNull();
  });
});
