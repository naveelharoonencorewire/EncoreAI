import { describe, it, expect } from 'vitest';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { ITEM_VIEW_TOPIC } from '../src/answer/framing';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const quiet = { custId: 999, name: 'Quiet Account', customerType: 'OEM' };

describe('an account that has stopped buying nothing', () => {
  it('says nothing has gone quiet rather than that it has no item figures', async () => {
    const list = await router().runItems({ customer: quiet, scope: scopeFromToken('dana'), sort: 'sales', view: 'lapsed' });
    expect(list.items).toEqual([]);
    const answer = new AnswerGenerationService(new FakeLlmProvider()).items(list, ITEM_VIEW_TOPIC.lapsed);
    expect(answer.written).toBe('Nothing Quiet Account used to buy has gone without an order in the last six months.');
    expect(answer.spoken).toBe(answer.written);
    expect(answer.written).not.toContain("I don't have item figures");
    expect(new ValidationService().validateItemList(answer, list).ok).toBe(true);
  });

  it('still says it has no item figures when the top list is empty', async () => {
    const list = await router().runItems({ customer: quiet, scope: scopeFromToken('dana'), sort: 'sales', view: 'top' });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).items(list, ITEM_VIEW_TOPIC.top);
    expect(answer.written).toBe("I don't have item figures for Quiet Account.");
  });
});
