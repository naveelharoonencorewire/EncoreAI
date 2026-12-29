import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { accountNumberIn, optionName, pickByLabel, clarificationIndex } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';
import { router } from './support/pipeline';
import { ConversationStateStore } from '../src/conversation/state.store';
import { RealtimeService } from '../src/realtime/realtime.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';

// one name can belong to several accounts in their data, so two of the fixture accounts are given one name here

const SHARED = 'Hatzel And Buehler';

class TwoOfOneName extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) =>
      c.custId === 1 || c.custId === 165 ? { ...c, name: SHARED, customerType: 'Contractor', aliases: [] } : c,
    );
  }
}

const scope = scopeFromToken('dana');

function resolver(): EntityResolutionService {
  return new EntityResolutionService(new TwoOfOneName(), new CacheService());
}

describe('the resolver with two accounts of one name', () => {
  it('asks which, and tells the two options apart by their number', async () => {
    const r = await resolver().resolve(SHARED, scope);
    expect(r.status).toBe('ambiguous');
    const labels = (r.candidates ?? []).map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining(['Contractor, account 209245-03', 'Contractor, account 311807-01']));
  });

  it('settles on the account whose number the option carries', async () => {
    const r = await resolver().resolve(`${SHARED} (Contractor, account 311807-01)`, scope);
    expect(r.status).toBe('resolved');
    expect(r.customer?.custId).toBe(165);
  });

  it('never picks one of them silently from a whole name in the words', async () => {
    // the pipeline tries this exactly when the resolver says ambiguous, and it must not take whichever account the book lists last
    expect(await resolver().accountNamedIn(`brief me on ${SHARED.toLowerCase()} please`, scope)).toBeNull();
    expect(await resolver().accountsNamedIn(`compare ${SHARED} and Singleton Company`, scope)).toEqual([
      expect.objectContaining({ custId: 184 }),
    ]);
  });
});

describe('reading a reply to the options', () => {
  const options = [`${SHARED} (Contractor, account 209245-03)`, `${SHARED} (Contractor, account 311807-01)`];

  it('takes the number typed on its own as the pick', () => {
    expect(pickByLabel('311807-01', options)).toBe(options[1]);
    expect(pickByLabel('the contractor one', options)).toBeNull();
  });

  it('takes a name typed whole as the pick, though it starts the other names offered', () => {
    const near = [
      'MERCURY MARINE (Industrial User-Transportation)',
      'MERCURY MARINE/A BRUNSWICK CO (OEM-Transportation, account 622)',
      'MERCURY MARINE/A BRUNSWICK CO (Industrial User-Transportation, account 738)',
    ];
    expect(pickByLabel('Mercury Marine', near)).toBe(near[0]);
    expect(pickByLabel('mercury marine/a brunswick co', near)).toBeNull();
    expect(pickByLabel(SHARED, options)).toBeNull();
  });

  it('keeps the number when the option is read as a name, and drops a label that only describes', () => {
    expect(accountNumberIn(options[0])).toBe('209245-03');
    expect(optionName(options[0])).toBe(options[0]);
    expect(optionName('Williams Collective (Government)')).toBe('Williams Collective');
  });
});

class ReadsABriefing extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const named = /hatzel/i.test(req.text) ? SHARED : c.entities.customerName;
    return {
      ...c,
      intent: 'customer_briefing',
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: named },
    };
  }
}

describe('the conversation', () => {
  it('carries the same structured choices over voice and resumes on option two', async () => {
    const data = new TwoOfOneName();
    const cache = new CacheService();
    const state = new ConversationStateStore();
    const p = pipeline({ data, state, llm: new ReadsABriefing() });
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new ReadsABriefing()),
      new ValidationService(),
      undefined,
      undefined,
      state,
      p,
    );
    const session = randomUUID();
    const first = (
      await svc.executeToolCall(
        scope,
        {
          sessionId: session,
          callId: 'first',
          name: 'GetCustomerBriefing',
          arguments: { customerName: SHARED, heard: `brief me on ${SHARED}` },
        },
        'c1',
      )
    ).result;
    expect(first.outcome).toBe('clarify');
    expect(first.clarificationOptions).toHaveLength(2);
    const second = (
      await svc.executeToolCall(
        scope,
        { sessionId: session, callId: 'second', name: 'GetCustomerReturns', arguments: { heard: 'option two' } },
        'c2',
      )
    ).result;
    expect(second.outcome).toBe('answered');
    expect(second.clarificationOptions).toBeUndefined();
    const chosen = await resolver().resolve(first.clarificationOptions![1], scope);
    expect(state.getOrCreate(session, scope).activeCustomer?.custId).toBe(chosen.customer?.custId);
  });
  it.each(['option 2', 'option two', 'the second one', '2'])(
    'resolves %s against the offered list and preserves the original request',
    async (selection) => {
      const p = pipeline({ llm: new ReadsABriefing(), data: new TwoOfOneName() });
      const session = randomUUID();
      const first = await p.run(session, scope, `brief me on ${SHARED}`, 'c1');
      const second = await p.run(session, scope, selection, 'c2');
      expect(second.outcome).toBe('answered');
      const chosen = await resolver().resolve(first.clarificationOptions[1], scope);
      expect(second.resolvedCustId).toBe(chosen.customer?.custId);
    },
  );
  it('keeps the choices available for an out-of-range reply instead of guessing', async () => {
    const p = pipeline({ llm: new ReadsABriefing(), data: new TwoOfOneName() });
    const session = randomUUID();
    const first = await p.run(session, scope, `brief me on ${SHARED}`, 'c1');
    const bad = await p.run(session, scope, 'option 9', 'c2');
    expect(bad.outcome).toBe('clarify');
    expect(bad.clarificationOptions).toEqual(first.clarificationOptions);
    expect(bad.resolvedCustId).toBeNull();
    expect((await p.run(session, scope, 'option 1', 'c3')).outcome).toBe('answered');
  });
  it('asks which of the two, then briefs the one whose number the rep gives', async () => {
    const data = new TwoOfOneName();
    const llm = new ReadsABriefing();
    const p = pipeline({ llm, data });
    const session = randomUUID();
    const first = await p.run(session, scope, `brief me on ${SHARED}`, 'c1');
    expect(first.outcome).toBe('clarify');
    expect(first.clarificationOptions).toEqual(expect.arrayContaining([`${SHARED} (Contractor, account 311807-01)`]));
    const second = await p.run(session, scope, '311807-01', 'c2');
    expect(second.outcome).toBe('answered');
    expect(second.resolvedCustId).toBe(165);
  });
});

describe('safe clarification selections', () => {
  it('does not interpret numbers in a new question as a choice', () => {
    expect(clarificationIndex('show revenue for 2 years')).toBeNull();
    expect(clarificationIndex('compare option 1 and option 2')).toBeNull();
  });
  it('recognizes the type with an account number in its label, as in the recent voice trace', () => {
    const choices = ['SCHULER-HAAS ELECTRI (CONTRACTOR, account 186770)', 'SCHULER-HAAS ELECTRI (Unassigned, account 186492)'];
    expect(pickByLabel('Pick contractor.', choices)).toBe(choices[0]);
    expect(pickByLabel(choices[1], choices)).toBe(choices[1]);
    expect(pickByLabel('yes', choices)).toBeNull();
  });
});

// a two word name, as short as a bare name is, shared by two accounts with their own labels
const SHORT = '3B SUPPLY';
const PICKED = `${SHORT} (account 311807-01)`;

class TwoOfAShortName extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return (await super.listCustomers(ids)).map((c) =>
      c.custId === 1
        ? { ...c, name: SHORT, customerType: 'Consulting Engineering', aliases: [] }
        : c.custId === 165
          ? { ...c, name: SHORT, customerType: null, aliases: [] }
          : c,
    );
  }
}

// names the account wherever the words do, with the intent each opening reads as, and a question when it reads none
class ReadsTheShortName extends FakeLlmProvider {
  constructor(private readonly misspeltReadsAs: 'customer_briefing' | 'clarification_required' = 'customer_briefing') {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    let intent = c.intent;
    if (/^top sales/i.test(req.text)) intent = 'revenue_facts';
    if (/^brief me on/i.test(req.text)) intent = 'customer_briefing';
    if (/^(?:breaf me on |3b supply$)/i.test(req.text)) intent = this.misspeltReadsAs;
    const unclear = intent === 'clarification_required';
    return {
      ...c,
      intent,
      requiresClarification: unclear,
      clarificationQuestion: unclear ? 'What would you like to know about 3b supply?' : null,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: /3b supply/i.test(req.text) ? SHORT : c.entities.customerName },
    } as Classification;
  }
}

function shortNameTalk(llm = new ReadsTheShortName()) {
  const state = new ConversationStateStore();
  return { p: pipeline({ llm, data: new TwoOfAShortName(), state }), session: randomUUID(), state };
}

describe('after one of two accounts of one name is picked', () => {
  it('draws the 12 month chart of the account picked when the summary is followed by graph it', async () => {
    const { p, session } = shortNameTalk();
    const first = await p.run(session, scope, 'Top sales over the last year for 3b supply', 'g1');
    expect(first.outcome).toBe('clarify');
    expect(first.clarificationOptions).toContain(PICKED);
    expect((await p.run(session, scope, PICKED, 'g2')).resolvedCustId).toBe(165);
    const graph = await p.run(session, scope, 'graph it', 'g3');
    expect(graph.clarificationQuestion).toBeNull();
    expect(graph.outcome).toBe('answered');
    expect(graph.resolvedCustId).toBe(165);
    expect(graph.answer?.chart?.points.length).toBe(12);
  });

  it('draws the chart for the pick when the account in play is held by its name alone', async () => {
    const { p, session, state } = shortNameTalk();
    await p.run(session, scope, 'Top sales over the last year for 3b supply', 'l1');
    await p.run(session, scope, PICKED, 'l2');
    // an account restored from the saved conversation is held with no number, so its name alone is all the follow-up can carry
    const held = state.getOrCreate(session, scope);
    held.activeCustomer = { custId: 165, name: SHORT, customerType: null };
    state.save(held);
    const graph = await p.run(session, scope, 'graph it', 'l3');
    expect(graph.clarificationQuestion).toBeNull();
    expect(graph.outcome).toBe('answered');
    expect(graph.resolvedCustId).toBe(165);
    expect(graph.answer?.chart?.points.length).toBe(12);
    expect(state.getOrCreate(session, scope).pendingClarification).toBeNull();
  });

  it('keeps the account in play when the model writes the shared name in its own case', async () => {
    class CasesItOwnWay extends ReadsTheShortName {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return req.text === 'Give me a visit brief for 3B SUPPLY'
          ? ({ ...c, entities: { ...c.entities, customerName: '3B Supply' } } as Classification)
          : c;
      }
    }
    const { p, session } = shortNameTalk(new CasesItOwnWay());
    await p.run(session, scope, 'Top sales over the last year for 3b supply', 'c1');
    await p.run(session, scope, PICKED, 'c2');
    const r = await p.run(session, scope, 'Give me a visit brief for 3B SUPPLY', 'c3');
    expect(r.clarificationQuestion).toBeNull();
    expect(r.resolvedCustId).toBe(165);
  });

  it.each(['customer_briefing', 'visit_brief'] as const)(
    'draws the 12 month chart of the account picked when a brief read as %s is followed by graph it',
    async (reading) => {
      class BriefsAs extends ReadsTheShortName {
        override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
          const c = await super.classify(req);
          return /^brief me on/i.test(req.text) ? ({ ...c, intent: reading } as Classification) : c;
        }
      }
      const { p, session } = shortNameTalk(new BriefsAs());
      expect((await p.run(session, scope, 'brief me on 3b supply', 'v1')).clarificationOptions).toContain(PICKED);
      const brief = await p.run(session, scope, PICKED, 'v2');
      expect(brief.outcome).toBe('answered');
      expect(brief.intent).toBe(reading);
      const graph = await p.run(session, scope, 'graph it', 'v3');
      expect(graph.clarificationQuestion).toBeNull();
      expect(graph.outcome).toBe('answered');
      expect(graph.resolvedCustId).toBe(165);
      expect(graph.answer?.chart?.points.length).toBe(12);
    },
  );

  it('answers the Briefing topic for the account picked by its number (#776)', async () => {
    const { p, session } = shortNameTalk(new ReadsTheShortName('clarification_required'));
    const first = await p.run(session, scope, '3b supply', 'b1');
    expect(first.outcome).toBe('clarify');
    expect(first.clarificationOptions).toContain(PICKED);
    const pick = await p.run(session, scope, '311807-01', 'b2');
    expect(pick.clarificationQuestion).toBe(`What would you like to know about ${SHORT}?`);
    const briefing = await p.run(session, scope, 'Briefing', 'b3');
    expect(briefing.clarificationQuestion).toBeNull();
    expect(briefing.outcome).toBe('answered');
    expect(briefing.resolvedCustId).toBe(165);
  });

  it.each(['customer_briefing', 'clarification_required'] as const)(
    'briefs the account picked when the question was a misspelt brief read as %s (#775)',
    async (reading) => {
      const { p, session } = shortNameTalk(new ReadsTheShortName(reading));
      const first = await p.run(session, scope, 'breaf me on 3b supply', 'm1');
      expect(first.outcome).toBe('clarify');
      expect(first.clarificationOptions).toContain(PICKED);
      const second = await p.run(session, scope, PICKED, 'm2');
      expect(second.clarificationQuestion).toBeNull();
      expect(second.outcome).toBe('answered');
      expect(second.intent).toBe('customer_briefing');
      expect(second.resolvedCustId).toBe(165);
    },
  );

  it('briefs the account picked when Briefing is typed after the brief, with its name filled in by the model (#776)', async () => {
    class FillsTheNameIn extends ReadsTheShortName {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        if (req.text !== 'Briefing') return c;
        return { ...c, intent: 'customer_briefing', entities: { ...c.entities, customerName: SHORT } } as Classification;
      }
    }
    const { p, session } = shortNameTalk(new FillsTheNameIn());
    await p.run(session, scope, 'brief me on 3b supply', 't1');
    expect((await p.run(session, scope, PICKED, 't2')).resolvedCustId).toBe(165);
    const typed = await p.run(session, scope, 'Briefing', 't3');
    expect(typed.clarificationQuestion).toBeNull();
    expect(typed.outcome).toBe('answered');
    expect(typed.resolvedCustId).toBe(165);
  });

  it('still offers what to look at when the name was all that was typed', async () => {
    const { p, session } = shortNameTalk();
    await p.run(session, scope, '3b supply', 'n1');
    const pick = await p.run(session, scope, PICKED, 'n2');
    expect(pick.clarificationQuestion).toBe(`What would you like to know about ${SHORT}?`);
  });

  it('keeps the account in play when a new typed question names the shared name again', async () => {
    const { p, session } = shortNameTalk();
    await p.run(session, scope, 'Top sales over the last year for 3b supply', 'f1');
    expect((await p.run(session, scope, PICKED, 'f2')).resolvedCustId).toBe(165);
    const fresh = await p.run(session, scope, 'brief me on 3b supply', 'f3');
    expect(fresh.clarificationQuestion).toBeNull();
    expect(fresh.outcome).toBe('answered');
    expect(fresh.resolvedCustId).toBe(165);
  });

  it('still asks which one when the shared name is typed with neither account in play', async () => {
    const { p, session } = shortNameTalk();
    const fresh = await p.run(session, scope, 'brief me on 3b supply', 'f1');
    expect(fresh.outcome).toBe('clarify');
    expect(fresh.clarificationQuestion).toMatch(/^Which one - /);
  });

  it('answers the other account of the shared name when its number is given', async () => {
    const { p, session } = shortNameTalk();
    const first = await p.run(session, scope, 'Top sales over the last year for 3b supply', 'o1');
    expect((await p.run(session, scope, PICKED, 'o2')).resolvedCustId).toBe(165);
    const other = (first.clarificationOptions ?? []).find((o) => o !== PICKED) as string;
    const r = await p.run(session, scope, `brief me on ${other}`, 'o3');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).not.toBe(165);
  });
});
