import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { validateAccountInView } from '../src/conversation/account-mentions';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { EntityContext } from '../src/data/entity-context.service';
import { ProgressBoard } from '../src/common/progress';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';

// the account open in the Accounts list is the one a typed question that names no account is about

const scope = scopeFromToken('dana');

describe('the account open in the list is checked before it is used', () => {
  it('is nothing when none is sent, and the account when it is one of theirs', async () => {
    const data = new MockDataProvider();
    expect(await validateAccountInView(undefined, scope, data)).toBeNull();
    const [one] = await data.listCustomers([scope.custIds[0]]);
    expect(await validateAccountInView(one.custId, scope, data)).toMatchObject({ custId: one.custId, name: one.name });
  });

  it('refuses an account outside their book without reading it, and anything that is not an id', async () => {
    const data = new MockDataProvider();
    const read = vi.spyOn(data, 'listCustomers');
    await expect(validateAccountInView(999_999, scope, data)).rejects.toMatchObject({ status: 403 });
    expect(read).not.toHaveBeenCalled();
    for (const raw of ['1', 1.5, null, {}, [1]])
      await expect(validateAccountInView(raw, scope, data)).rejects.toMatchObject({ status: 400 });
  });

  it('refuses an account in their book that the data no longer has', async () => {
    const data = new MockDataProvider();
    vi.spyOn(data, 'listCustomers').mockResolvedValue([]);
    await expect(validateAccountInView(scope.custIds[0], scope, data)).rejects.toMatchObject({ status: 403 });
  });
});

// "Briefing" typed on its own names no account, as the classifier reads it
class ReadsABareBriefing extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text !== 'Briefing') return c;
    return {
      ...c,
      intent: 'customer_briefing',
      requiresClarification: false,
      clarificationQuestion: null,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }
}

async function talk() {
  const state = new ConversationStateStore();
  const data = new MockDataProvider();
  const p = pipeline({ llm: new ReadsABareBriefing(), state, data });
  const [williams] = (await data.listCustomers(scope.custIds)).filter((c) => c.name === 'Williams Collective');
  return { p, state, session: randomUUID(), williams };
}

describe('a typed question with an account open in the list', () => {
  it('asks which customer for a bare Briefing in a new conversation with none open', async () => {
    const { p, session } = await talk();
    const r = await p.run(session, scope, 'Briefing', 'n1');
    expect(r.outcome).toBe('clarify');
  });

  it('briefs the account open in the list when Briefing is typed in a new conversation', async () => {
    const { p, session, williams } = await talk();
    p.putInPlay(session, scope, williams);
    const r = await p.run(session, scope, 'Briefing', 'n2');
    expect(r.clarificationQuestion).toBeNull();
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(williams.custId);
  });

  it('answers the account the words name over the one open in the list', async () => {
    const { p, session, williams } = await talk();
    p.putInPlay(session, scope, williams);
    const r = await p.run(session, scope, 'Show monthly sales for Hollis Partners', 'n3');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Hollis Partners');
  });

  it('takes the account open in the list over the one an earlier answer was about', async () => {
    const { p, session, williams } = await talk();
    await p.run(session, scope, 'Show monthly sales for Hollis Partners', 'n4');
    p.putInPlay(session, scope, williams);
    const r = await p.run(session, scope, 'Briefing', 'n5');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(williams.custId);
  });
});

describe('the account open in the list, sent with a typed question', () => {
  function controller(data: MockDataProvider): ConversationController {
    return new ConversationController(
      pipeline({ llm: new ReadsABareBriefing(), data }),
      new ThreadStore(new InMemoryThreadRepository()),
      { record: () => {} } as unknown as TelemetryService,
      { append: () => {} } as unknown as TranscriptLog,
      data,
      new EntityContext(0),
      new ProgressBoard(),
    );
  }

  it('briefs that account for a bare Briefing, and an @ pick in the words wins over it', async () => {
    const data = new MockDataProvider();
    const accounts = await data.listCustomers(scope.custIds);
    const williams = accounts.find((c) => c.name === 'Williams Collective')!;
    const hollis = accounts.find((c) => c.name === 'Hollis Partners')!;
    const c = controller(data);
    const briefed = await c.message(scope, 'c1', { sessionId: randomUUID(), text: 'Briefing', accountInView: williams.custId });
    expect(briefed.outcome).toBe('answered');
    expect(briefed.answer?.written).toContain(williams.name);
    expect((await c.message(scope, 'c0', { sessionId: randomUUID(), text: 'Briefing' })).outcome).toBe('clarify');
    const text = `Brief me on ${hollis.name}`;
    const picked = await c.message(scope, 'c2', {
      sessionId: randomUUID(),
      text,
      accountInView: williams.custId,
      accountMentions: [{ custId: hollis.custId, start: text.indexOf(hollis.name), end: text.length }],
    });
    expect(picked.answer?.written).toContain(hollis.name);
    expect(picked.answer?.written).not.toContain(williams.name);
  });

  it('refuses an account outside their book', async () => {
    const c = controller(new MockDataProvider());
    await expect(c.message(scope, 'c3', { sessionId: randomUUID(), text: 'Briefing', accountInView: 999_999 })).rejects.toMatchObject({
      status: 403,
    });
  });
});
