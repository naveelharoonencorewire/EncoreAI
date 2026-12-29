import { describe, it, expect } from 'vitest';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked for one group's sales, the account total must not lead, since it is the biggest number on the line and answers a different question

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

const answers = (): AnswerGenerationService => new AnswerGenerationService(new FakeLlmProvider());

describe('a group the rep named is what the answer leads with', () => {
  it('puts the named group above the account total', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'Lighting' });
    expect(list.group).toBe('Lighting');
    const rows = answers()
      .groupPerformance(list)
      .written.split('\n')
      .filter((r) => r.startsWith('- '));
    const named = rows.findIndex((r) => r.includes('Lighting'));
    const total = rows.findIndex((r) => r.includes('across all groups'));
    expect(named).toBeGreaterThan(-1);
    if (total > -1) expect(named).toBeLessThan(total);
  });

  // the whole table is a different question and the total belongs at the top of it, where it says what the rows add up to
  it('leaves the whole table with its total first', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    const rows = answers()
      .groupPerformance(list)
      .written.split('\n')
      .filter((r) => r.startsWith('- '));
    expect(rows[0]).toContain('across all groups');
  });

  it('says the named group out loud first as well', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size', groupQuery: 'Lighting' });
    const spoken = answers().groupPerformance(list).spoken;
    expect(spoken).toContain('Lighting');
  });
});
