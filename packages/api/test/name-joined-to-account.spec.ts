import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { nameJoinedTo } from '@nudge/shared';
import type { PermissionScope } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// with an account in play the model reads "EMCOR / CTSI" as that account, though the words name a company outside the book

const NO_FIGURES: CustomerRecord = { custId: 9101, name: 'EMCOR', customerType: 'CONTRACTOR', aliases: [] };

class WithAnUnanswered extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const listed = await super.listCustomers(ids);
    return ids.includes(NO_FIGURES.custId) ? [...listed, NO_FIGURES] : listed;
  }
}

// reads a name alone as research and names the account in play when there is one, as the live model does
class InPlayEcho extends FakeLlmProvider {
  readonly askedTheTrade: string[] = [];
  // hands the question back as given, so the names masked out of it reach the trade as they were sent
  async standalone({ question }: { question: string }): Promise<string> {
    return question;
  }
  override async industry(question: string): ReturnType<FakeLlmProvider['industry']> {
    this.askedTheTrade.push(question);
    return super.industry(question);
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const inPlay = req.state?.activeCustomer?.name ?? null;
    const named = inPlay ?? /about (.+?)\??$/i.exec(req.text)?.[1] ?? null;
    if (!inPlay && !req.text.includes('/'))
      return {
        ...c,
        intent: 'research',
        recommendedTool: null,
        entities: { ...c.entities, customerName: named },
        researchSubject: named,
        researchNeeds: 'background',
      } as typeof c;
    return {
      ...c,
      intent: 'customer_briefing',
      recommendedTool: 'GetCustomerBriefing',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: named },
    };
  }
}

const dana = scopeFromToken('dana');
const scope: PermissionScope = { ...dana, unansweredCustIds: [...(dana.unansweredCustIds ?? []), NO_FIGURES.custId] };

describe('a company named with an account of theirs inside it', () => {
  it('reads the whole name either side of the slash, and nothing without one', () => {
    expect(nameJoinedTo('Tell me about EMCOR / CTSI', 'EMCOR')).toBe('EMCOR / CTSI');
    expect(nameJoinedTo('Tell me about EMCOR/CTSI?', 'EMCOR')).toBe('EMCOR/CTSI');
    expect(nameJoinedTo('what about CTSI / emcor', 'EMCOR')).toBe('CTSI / emcor');
    expect(nameJoinedTo('Tell me about EMCOR', 'EMCOR')).toBeNull();
    expect(nameJoinedTo('Tell me about EMCOR and/or Shelton', 'EMCOR')).toBeNull();
    expect(nameJoinedTo('Tell me about EMCOR / them', 'EMCOR')).toBeNull();
    expect(nameJoinedTo('Tell me about SUPEREMCOR / CTSI', 'EMCOR')).toBeNull();
  });

  it('answers it as outside the book rather than as the account in play', async () => {
    const p = pipeline({ llm: new InPlayEcho(), data: new WithAnUnanswered() });
    const session = randomUUID();
    const first = await p.run(session, scope, 'Tell me about EMCOR', 'c1');
    expect(first.answer?.written ?? '').toContain('EMCOR');
    const asked = await p.run(session, scope, 'Tell me about EMCOR / CTSI', 'c2');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe("I can't find EMCOR / CTSI in your accounts. Shall I look them up on the web?");
    const r = await p.run(session, scope, 'yes', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.written ?? '').toMatch(/^EMCOR \/ CTSI isn't one of your accounts, so this is from their published pages\./);
  });

  it('asks the trade about the company by its whole name, with no account masked out of it', async () => {
    const llm = new InPlayEcho();
    const p = pipeline({ llm, data: new WithAnUnanswered() });
    const session = randomUUID();
    await p.run(session, scope, 'Tell me about EMCOR', 'c1');
    await p.run(session, scope, 'Tell me about EMCOR / CTSI', 'c2');
    expect(llm.askedTheTrade).toEqual([]);
    await p.run(session, scope, 'yes', 'c3');
    const asked = llm.askedTheTrade.at(-1) ?? '';
    expect(asked).toContain('EMCOR / CTSI');
    expect(asked).not.toContain('this customer');
  });

  it('keeps an account of theirs named whole beside the slash, as it would with nothing in play', async () => {
    const p = pipeline({ llm: new InPlayEcho(), data: new WithAnUnanswered() });
    const session = randomUUID();
    await p.run(session, scope, 'Tell me about Williams Collective', 'c1');
    const r = await p.run(session, scope, 'Tell me about Williams Collective / CTSI', 'c2');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });
});
