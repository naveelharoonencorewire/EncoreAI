import { describe, expect, it } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { CLARIFY_LIMIT, NO_ACCOUNT_TO_ASK_ABOUT } from '@nudge/shared';
import { pipeline } from './support/pipeline';

// a rep asked which account over and over gives up, so the streak is counted, read, and stops the asking

describe('being asked which account, over and over', () => {
  it('stops asking and says why, rather than asking forever', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    const outcomes: string[] = [];
    const said: string[] = [];
    // the same unanswerable turn repeated, which is what a rep does when the answer they gave was not taken
    for (let i = 0; i < CLARIFY_LIMIT + 1; i += 1) {
      const r = await p.run('s1', scope, 'what were their sales last month', `c${i}`);
      outcomes.push(r.outcome);
      said.push(r.answer?.spoken ?? r.clarificationQuestion ?? '');
    }
    expect(outcomes.slice(0, CLARIFY_LIMIT)).toEqual(Array(CLARIFY_LIMIT).fill('clarify'));
    // the turn after the budget is spent is an answer, not another question
    expect(outcomes[CLARIFY_LIMIT]).toBe('unsupported');
    expect(said[CLARIFY_LIMIT]).toBe(NO_ACCOUNT_TO_ASK_ABOUT);
  });

  // the line has to tell the rep what to do next, since a bare "I cannot help" is what makes a rep close the tab
  it('says how to get an answer both ways', () => {
    expect(NO_ACCOUNT_TO_ASK_ABOUT).toContain('say the name');
    expect(NO_ACCOUNT_TO_ASK_ABOUT).toContain('without naming anyone');
  });

  // the budget renews after the explanation, so a later question is asked about and not refused on sight
  it('asks again about a different question after it has explained itself once', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    for (let i = 0; i < CLARIFY_LIMIT + 1; i += 1) await p.run('s3', scope, 'what were their sales last month', `c${i}`);
    const next = await p.run('s3', scope, 'what were their sales last month', 'cn');
    expect(next.outcome).toBe('clarify');
  });

  // naming an account has to clear the streak, or a rep who answers correctly is cut off two questions later
  it('starts counting again once an account is named', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('s2', scope, 'what were their sales last month', 'c1');
    await p.run('s2', scope, 'brief me on Williams Collective', 'c2');
    const after = await p.run('s2', scope, 'what were their sales last month', 'c3');
    expect(after.outcome).not.toBe('unsupported');
  });
});
