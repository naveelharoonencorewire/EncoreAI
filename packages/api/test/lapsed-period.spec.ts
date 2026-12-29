import { describe, it, expect } from 'vitest';
import type { CustomerRef } from '@nudge/shared';
import type { LapsedItemRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { lapsedSpan } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// "was worth" has to say what period it covers, which is a fixed year cut back from the ledger's last invoice
const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

class Anchored extends MockDataProvider {
  override async getLapsedItems(): Promise<LapsedItemRow[]> {
    return [{ code: 'LGT-9903', group: 'Lighting', wasWorth: 14_800, lastBought: '2025-09-12', anchor: '2026-03-31' }];
  }
}

describe('the lapsed list says which dates its sales cover', () => {
  it('names the year before the quiet six months', () => {
    expect(lapsedSpan('2026-03-31')).toEqual({ from: '3 October 2024', to: '1 October 2025' });
    expect(lapsedSpan(null)).toBeNull();
  });

  it('puts the dates in the title and the answer stays grounded', async () => {
    const list = await router(new Anchored()).runItems({
      customer: williams,
      scope: scopeFromToken('priya'),
      sort: 'sales',
      view: 'lapsed',
    });
    expect(list.title).toBe('items they bought from 3 October 2024 to 1 October 2025 and have not bought since');
    expect(list.items[0].facts[0].label).toBe('Sales in that period');
    const answer = new AnswerGenerationService(new FakeLlmProvider()).items(list);
    expect(answer.written).toContain('3 October 2024 to 1 October 2025');
    expect(new ValidationService().validateItemList(answer, list).ok).toBe(true);
  });
});
