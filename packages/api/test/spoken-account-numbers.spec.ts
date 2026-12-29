import { describe, expect, it } from 'vitest';
import { pickByLabel, spokenAccountNameKey } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { CacheService } from '../src/cache/cache.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { pipeline } from './support/pipeline';

const scope = scopeFromToken('priya');

class NumberedAccounts extends MockDataProvider {
  constructor(private readonly otherName = 'Williams Electric') {
    super();
  }

  override async listCustomers(ids: number[]) {
    return (await super.listCustomers(ids)).map((c) => ({
      ...c,
      name: c.custId === 1 ? '3 GALS INDUSTRIAL' : this.otherName,
      accountNumber: c.custId === 1 ? '10284' : '10285',
      aliases: [],
    }));
  }
}

const spoken = (heard: string) => ({ heard, said: heard });

describe('whole account names containing numbers', () => {
  it.each([
    ['Three Gals Industrial', '3 GALS INDUSTRIAL'],
    ['Shop Twenty-One', 'SHOP 21'],
    ['Nine Hundred and Forty-Two Supply', '942 SUPPLY'],
    ['One Thousand Two Hundred and Five Electric', '1205 ELECTRIC'],
    ['Twenty Thousand and Four Electric', '20,004 ELECTRIC'],
    ['One Hundred Thousand Supply', '100000 SUPPLY'],
    ['Power Zero!', 'POWER 0'],
    ['Three-Gals Industrial', '3-GALS INDUSTRIAL'],
  ])('compares %s with %s', (heard, stored) => {
    expect(spokenAccountNameKey(heard)).not.toBeNull();
    expect(spokenAccountNameKey(heard)).toBe(spokenAccountNameKey(stored));
  });

  it.each([
    ['Three Gal Industrial', '3 GALS INDUSTRIAL'],
    ['Three Gals Industrial', '03 GALS INDUSTRIAL'],
    ['Three M Electric', '3M ELECTRIC'],
    ['Third Street Electric', '3RD STREET ELECTRIC'],
    ['Three Five Industrial', '35 INDUSTRIAL'],
    ['Three Point Five Industrial', '3.5 INDUSTRIAL'],
  ])('keeps %s distinct from %s', (heard, stored) => {
    expect(spokenAccountNameKey(heard) ?? heard).not.toBe(spokenAccountNameKey(stored) ?? stored);
  });

  it('does not treat a bare numeral or a choice index as a customer name', () => {
    expect(spokenAccountNameKey('three')).toBeNull();
    expect(spokenAccountNameKey('3')).toBeNull();
    expect(pickByLabel('three', ['3 GALS INDUSTRIAL (account)'], true)).toBeNull();
  });

  it('matches the whole heard account and preserves its original name and account ID', async () => {
    const resolver = new EntityResolutionService(new NumberedAccounts(), new CacheService());
    const expected = { custId: 1, name: '3 GALS INDUSTRIAL', accountNumber: '10284' };
    expect((await resolver.resolve('Three Gals Industrial', scope, 'voice')).customer).toMatchObject(expected);
    expect((await resolver.resolve('Three Gals Industrial', scope, 'text')).status).toBe('none');
    expect((await resolver.resolve('account number 10284', scope, 'voice')).customer).toMatchObject(expected);
    expect((await resolver.resolve('Three Gals Industrial', { ...scope, custIds: [165] }, 'voice')).status).toBe('none');
  });

  it('clarifies when two accounts sound the same and still lets an explicit numbered choice resolve', async () => {
    const data = new NumberedAccounts('THREE GALS INDUSTRIAL');
    const resolver = new EntityResolutionService(data, new CacheService());
    const result = await resolver.resolve('Three Gals Industrial', scope, 'voice');
    expect(result.status).toBe('ambiguous');
    expect(result.candidates?.map((c) => c.custId).sort()).toEqual([1, 165]);
    const candidates = result.candidates!.map((c) => `${c.name} (${c.label})`);
    expect(pickByLabel('Three Gals Industrial', candidates, true)).toBeNull();
    expect((await resolver.resolve(candidates[0], scope, 'voice')).customer?.custId).toBe(result.candidates![0].custId);
    expect((await resolver.resolve('Three Gals Industrial', scope, 'text')).customer?.custId).toBe(165);
  });

  it('does not substitute a different number in an otherwise similar account name', async () => {
    const resolver = new EntityResolutionService(new NumberedAccounts('4 GALS INDUSTRIAL'), new CacheService());
    expect((await resolver.resolve('Four Gals Industrial', scope, 'voice')).customer?.custId).toBe(165);
    expect((await resolver.resolve('Five Gals Industrial', scope, 'voice')).customer).toBeUndefined();
  });
});

describe('spoken questions about numbered accounts', () => {
  it('briefs a numbered account when the transcript spells out its number', async () => {
    const p = pipeline({ data: new NumberedAccounts() });
    const question = 'What should I talk to Three Gals Industrial about?';
    const result = await p.run('voice', scope, question, 'corr', undefined, spoken(question));
    expect(result).toMatchObject({ outcome: 'answered', intent: 'customer_briefing', resolvedCustId: 1 });
  });

  it('accepts the repeated full name from the clarification list and resumes the original briefing', async () => {
    const state = new ConversationStateStore();
    const p = pipeline({ data: new NumberedAccounts(), state });
    const originalText = 'What should I talk to Three Gal Industrial about?';
    state.getOrCreate('voice', scope).pendingClarification = {
      expecting: 'customer',
      question: 'Which account?',
      originalText,
      candidates: ['Williams Electric (account)', '3 GALS INDUSTRIAL (account)'],
    };
    const reply = 'Three Gals Industrial';
    const result = await p.run('voice', scope, reply, 'corr', undefined, spoken(reply));
    expect(result).toMatchObject({ outcome: 'answered', intent: 'customer_briefing', resolvedCustId: 1 });
    expect(result.clarificationOptions).toEqual([]);
  });

  it('asks before answering about accounts with the same spoken name and resumes from an explicit choice', async () => {
    const p = pipeline({ data: new NumberedAccounts('THREE GALS INDUSTRIAL') });
    const question = 'What should I talk to Three Gals Industrial about?';
    const first = await p.run('choice', scope, question, 'first', undefined, spoken(question));
    expect(first).toMatchObject({ outcome: 'clarify', resolvedCustId: null });
    expect(first.clarificationOptions).toHaveLength(2);
    const repeated = 'Three Gals Industrial';
    const again = await p.run('choice', scope, repeated, 'again', undefined, spoken(repeated));
    expect(again).toMatchObject({ outcome: 'clarify', resolvedCustId: null });
    const reply = 'option 2';
    const picked = await p.run('choice', scope, reply, 'selected', undefined, spoken(reply));
    expect(picked).toMatchObject({ outcome: 'answered', intent: 'customer_briefing' });
    expect(again.clarificationOptions[1]).toContain(picked.resolvedCustomerName);
  });

  it('keeps the current account for a spoken time range', async () => {
    const p = pipeline({ data: new NumberedAccounts('3 MONTHS') });
    const first = 'What should I talk to 3 Gals Industrial about?';
    const started = await p.run('period', scope, first, 'first');
    expect(started.resolvedCustId).toBe(1);
    const question = 'What were their sales over the last three months?';
    const result = await p.run('period', scope, question, 'next', undefined, spoken(question));
    expect(result).toMatchObject({ outcome: 'answered', resolvedCustId: 1 });
  });
});
