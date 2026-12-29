import { describe, expect, it } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { itemCodeAsked } from '../src/pipeline/words';
import { pipeline } from './support/pipeline';

// a who-makes question about one of their item codes is answered from the prefix map and their orders, never searched for as a part number

const scope = scopeFromToken('dana');

// the live classifier files "who makes item 7281?" as a trade question, which the trade search answers with whatever part shares the number
class ReadsItAsTrade extends FakeLlmProvider {
  industryCalls = 0;
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return /\bwho makes\b/i.test(req.text) ? { ...c, intent: 'industry_knowledge', entities: { ...c.entities, customerName: null } } : c;
  }
  override async industry(...args: Parameters<FakeLlmProvider['industry']>): ReturnType<FakeLlmProvider['industry']> {
    this.industryCalls += 1;
    return super.industry(...args);
  }
}

describe('the code in the question', () => {
  it('reads a code after a word for an item, and a bare number as unnamed', () => {
    expect(itemCodeAsked('Who makes item 7281?')).toEqual({ code: '7281', named: true });
    expect(itemCodeAsked('who makes sku lt-5521')).toEqual({ code: 'LT-5521', named: true });
    expect(itemCodeAsked('who makes 4325394')).toEqual({ code: '4325394', named: false });
    expect(itemCodeAsked('who makes the best lighting controls')).toBeNull();
    expect(itemCodeAsked('who made $4,500 of sales')).toBeNull();
  });
});

describe('the pipeline', () => {
  it('answers a code the account in play bought from their orders, with no search', async () => {
    const llm = new ReadsItAsTrade();
    const p = pipeline({ llm });
    await p.run('m1', scope, 'brief me on Williams Collective', 'c1');
    const r = await p.run('m1', scope, 'Who makes item 4325394?', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetInvoiceOrSkuHistory');
    expect(r.answer?.written).toContain("Item 4325394 is one of your own item codes, and it doesn't say who makes it");
    expect(r.answer?.written).toContain('Williams Collective last bought it on 15 Jun 2025 (invoice S4789497).');
    expect(r.answer?.spoken).toContain('Williams Collective last bought it on 15 Jun 2025.');
    expect(llm.industryCalls).toBe(0);
  });

  it('takes a bare number the account in play bought as theirs', async () => {
    const llm = new ReadsItAsTrade();
    const p = pipeline({ llm });
    await p.run('m2', scope, 'brief me on Williams Collective', 'c1');
    const r = await p.run('m2', scope, 'who makes 4325394', 'c2');
    expect(r.answer?.written).toContain('one of your own item codes');
    expect(llm.industryCalls).toBe(0);
  });

  it('names the maker where the prefix map knows the code', async () => {
    const llm = new ReadsItAsTrade();
    const r = await pipeline({ llm }).run('m3', scope, 'who makes item SQD-QO120', 'c1');
    expect(r.answer?.written).toBe('By your item code, SQD-QO120 is from Schneider Electric.');
    expect(llm.industryCalls).toBe(0);
  });

  it('says a numbered item names nobody with no account in play', async () => {
    const llm = new ReadsItAsTrade();
    const r = await pipeline({ llm }).run('m4', scope, 'Who makes item 7281?', 'c1');
    expect(r.answer?.written).toBe("Item 7281 is one of your own item codes, and it doesn't say who makes it, so I can't name a brand.");
    expect(r.tool).toBeNull();
    expect(llm.industryCalls).toBe(0);
  });

  it("leaves a maker's own part number to the search", async () => {
    const llm = new ReadsItAsTrade();
    await pipeline({ llm }).run('m5', scope, 'who makes part 1N4007', 'c1');
    expect(llm.industryCalls).toBe(1);
  });

  it('leaves a bare number nobody in play bought to the search', async () => {
    const llm = new ReadsItAsTrade();
    await pipeline({ llm }).run('m6', scope, 'who makes the 7280 series potentiometer', 'c1');
    expect(llm.industryCalls).toBe(1);
  });
});
