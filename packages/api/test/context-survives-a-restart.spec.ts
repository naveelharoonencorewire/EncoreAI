import { describe, it, expect } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import type { InteractionLogWriter } from '../src/common/interaction-log.writer';
import type { LastCustomer } from '../src/common/interaction-log.writer';
import { pipeline } from './support/pipeline';

// the conversation the rep can see is in their database and the context behind it was only ever in memory, so a restart would keep one and lose the other

const THREAD = 'thread-1';

function reader(last: LastCustomer | null, seen: string[] = []): InteractionLogWriter {
  return {
    record: () => undefined,
    lastCustomer: async (_owner, threadId) => {
      seen.push(threadId);
      return last;
    },
    madeBy: async () => null,
  };
}

// a pipeline with nothing in memory, which is what a restarted process looks like to the next question
describe('the account a rep was discussing survives the process that forgot it', () => {
  it('answers a follow-up after a restart rather than asking which customer', async () => {
    const p = pipeline({ interactions: reader({ custId: 1, name: 'Williams Collective' }) });
    const r = await p.run('s1', scopeFromToken('dana'), 'what about their orders', 'corr', THREAD);
    expect(r.outcome).not.toBe('clarify');
    expect(r.resolvedCustId).toBe(1);
  });

  // the whole danger, since a restored account is one nobody authorised on this request, and priya is used because priya does not hold 184 where dana does
  it('refuses to restore an account outside the rep permission', async () => {
    const p = pipeline({ interactions: reader({ custId: 184, name: 'Singleton Company' }) });
    const r = await p.run('s2', scopeFromToken('priya'), 'what about their orders', 'corr', THREAD);
    expect(r.resolvedCustId).not.toBe(184);
    expect(r.outcome).toBe('clarify');
  });

  // the same rep with an account they DO hold, or the test above would pass on a restore that never happened at all
  it('restores an account the rep does hold', async () => {
    const p = pipeline({ interactions: reader({ custId: 165, name: 'Hollis Partners' }) });
    const r = await p.run('s2b', scopeFromToken('priya'), 'what about their orders', 'corr', THREAD);
    expect(r.resolvedCustId).toBe(165);
  });

  it('asks as before when the thread carried no account', async () => {
    const p = pipeline({ interactions: reader(null) });
    const r = await p.run('s3', scopeFromToken('dana'), 'what about their orders', 'corr', THREAD);
    expect(r.outcome).toBe('clarify');
  });

  it('reads nothing when the browser sent no thread', async () => {
    const seen: string[] = [];
    const p = pipeline({ interactions: reader({ custId: 1, name: 'Williams Collective' }, seen) });
    await p.run('s4', scopeFromToken('dana'), 'what about their orders', 'corr');
    expect(seen).toEqual([]);
  });

  // an account the rep names themselves still wins, so restoring another one alongside it changes nothing
  it('lets the account the rep named beat the one put back', async () => {
    const p = pipeline({ interactions: reader({ custId: 1, name: 'Williams Collective' }) });
    const r = await p.run('s5', scopeFromToken('dana'), 'how many orders has Hollis Partners placed', 'corr', THREAD);
    expect(r.resolvedCustId).toBe(165);
  });

  it('reads once for a session rather than on every turn', async () => {
    const seen: string[] = [];
    const p = pipeline({ interactions: reader(null, seen) });
    const scope = scopeFromToken('dana');
    await p.run('s6', scope, 'what about their orders', 'corr', THREAD);
    await p.run('s6', scope, 'and their returns', 'corr', THREAD);
    expect(seen).toHaveLength(1);
  });
});
