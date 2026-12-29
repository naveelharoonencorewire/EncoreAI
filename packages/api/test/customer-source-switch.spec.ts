import { describe, expect, it, vi } from 'vitest';
import type { Classification } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider } from '../src/research/research.provider';
import { pipeline } from './support/pipeline';

const scope = scopeFromToken('dana');

// the source is read per turn even when the intent points the other way, as the real model supplies it
class SourceRouter extends FakeLlmProvider {
  organizeResearch = vi.fn();
  override async classify(input: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(input);
    if (['Where are they located?', 'Who owns them?', 'When was the company founded?', 'Headquarters?'].includes(input.text)) {
      return { ...c, intent: 'customer_briefing', informationSource: 'web', researchScope: 'focused', researchSubject: null };
    }
    return c;
  }
}

describe('switching sources while an account is selected', () => {
  it('moves from warehouse to several published questions and back to warehouse without losing the account', async () => {
    const look = vi.fn<ResearchProvider['look']>().mockResolvedValue({ findings: [], message: 'No verified published information found.' });
    const research: ResearchProvider = { look, explain: vi.fn().mockResolvedValue(null) };
    const writer = new SourceRouter();
    const p = pipeline({ llm: writer, research });

    const first = await p.run('sources', scope, 'What has Williams Collective stopped buying?', 'c1');
    expect(first.tool).toBe('GetCustomerItems');
    for (const question of ['Where are they located?', 'Who owns them?', 'When was the company founded?', 'Headquarters?']) {
      const result = await p.run('sources', scope, question, 'c2');
      expect(result.intent, `${question}: ${JSON.stringify(result.spans)}`).toBe('research');
      expect(result.outcome).toBe('not_found');
      expect(result.clarificationOptions).toEqual([]);
      expect(look).toHaveBeenLastCalledWith(expect.objectContaining({ question, subject: 'Williams Collective', focused: true }));
    }
    const last = await p.run('sources', scope, 'What are their top items?', 'c3');
    expect(last.tool).toBe('GetCustomerItems');
    expect(last.resolvedCustId).toBe(1);
    expect(look).toHaveBeenCalledTimes(4);
    expect(writer.organizeResearch).not.toHaveBeenCalled();
  });
});
