import { describe, expect, it } from 'vitest';
import type { CustomerRecord } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { toClassification } from '../src/realtime/voice-turn';
import { pipeline } from './support/pipeline';

const scope = scopeFromToken('dana');

class WilliamsAccounts extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) =>
      c.custId === 1
        ? { ...c, name: 'Williams Township', aliases: [] }
        : c.custId === 165
          ? { ...c, name: 'Williams Collective', aliases: [] }
          : c,
    );
  }
}

function voice(words: string, customerName: string, name = 'GetCustomerItems') {
  return {
    heard: words,
    said: words,
    asked: words,
    called: `${name}(${customerName})`,
    hint: toClassification({ name, callId: 'test', sessionId: 'test', arguments: { customerName, view: 'lapsed' } }, words)!,
  };
}

describe('account identity in spoken requests and corrections', () => {
  it.each(['What has Williams Collective stopped buying?', 'what has williams collective stopped buying?'])(
    'uses the requested account when the spoken tool retained the previous one: %s',
    async (words) => {
      const p = pipeline({ data: new WilliamsAccounts() });
      const first = 'What has Williams Township stopped buying?';
      await p.run('switch', scope, first, 'first', undefined, voice(first, 'Williams Township'));
      const result = await p.run('switch', scope, words, 'next', undefined, voice(words, 'Williams Township'));
      expect(result.outcome).toBe('answered');
      expect(result.resolvedCustId).toBe(165);
      expect(result.answer?.written).toContain('Williams Collective');
      expect(result.answer?.written).not.toContain('Williams Township');
    },
  );

  it.each([
    'I asked about Williams Collective, not Williams Township.',
    'I meant Williams Collective, not Williams Township.',
    'No, Williams Collective, not Williams Township.',
  ])('keeps the stopped-buying question and excludes the rejected account: %s', async (words) => {
    const p = pipeline({ data: new WilliamsAccounts() });
    const first = 'What has Williams Township stopped buying?';
    await p.run('correction', scope, first, 'first', undefined, voice(first, 'Williams Township'));
    const result = await p.run('correction', scope, words, 'next', undefined, voice(words, 'Williams Collective', 'GetCustomerBriefing'));
    expect(result.outcome).toBe('answered');
    expect(result.resolvedCustId, JSON.stringify(result.spans)).toBe(165);
    expect(result.intent).toBe('item_facts');
    expect(result.answer?.written).toMatch(/have not bought since|without an order in the last six months/);
    expect(result.answer?.written).not.toContain('Williams Township');
  });

  it.each(
    [
      'What has Williams Collective stopped buying?',
      'what has williams collective stopped buying?',
      'I asked about williams collective, not williams township.',
    ].flatMap((words) => ['Williams Township', 'Williams Collective'].map((name) => [words, name])),
  )('does not substitute Township for a missing account: %s (tool named %s)', async (words, name) => {
    class MissingCollective extends WilliamsAccounts {
      override async listCustomers(ids: number[]) {
        return (await super.listCustomers(ids)).filter((c) => c.custId !== 165);
      }
    }
    const p = pipeline({ data: new MissingCollective() });
    const first = 'What has Williams Township stopped buying?';
    await p.run('missing', scope, first, 'first', undefined, voice(first, 'Williams Township'));
    const result = await p.run('missing', scope, words, 'next', undefined, voice(words, name));
    expect(result.resolvedCustId).toBeNull();
    expect(result.tool).toBeNull();
    expect(result.answer?.written ?? '').not.toContain('$');
  });

  it('never treats a fresh correction as a request to answer about both names', async () => {
    const p = pipeline({ data: new WilliamsAccounts() });
    const words = 'I asked about Williams Collective, not Williams Township.';
    const result = await p.run('fresh', scope, words, 'next', undefined, voice(words, 'Williams Collective', 'GetCustomerBriefing'));
    expect(result.resolvedCustId).toBe(165);
    expect(result.answer?.written).not.toContain('Williams Township');
  });
});
