import { describe, it, expect } from 'vitest';
import { endsOnACompany } from '@nudge/shared';
import type { GroupOpportunityRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { codeShortens, groupsForWord, opportunityGroupIn } from '../src/data/portfolio-group';
import { rankOpportunities, walletShareFigures } from '../src/data/wallet-share';
import { asksForTheBiggest, groupAskedFor } from '../src/pipeline/words';
import { pipeline as buildPipeline } from './support/pipeline';

// seven lighting accounts filed two ways, as one distributor files them by name and another by code, plus wire and gear beside them
function rows(custIds: number[]): GroupOpportunityRow[] {
  const at = (i: number) => custIds[i % custIds.length];
  const lighting = [9000, 8000, 7000, 6000, 5000, 4000, 3000].map((gp, i) => ({
    custId: at(i),
    name: `Lit Account ${i + 1}`,
    category: i % 2 === 0 ? 'Lighting' : 'LTNG',
    grossProfit: gp,
    realistic: gp * 2,
    bought: 1000,
    couldBuy: 50000,
  }));
  return [
    ...lighting,
    { custId: at(7), name: 'Wire Account', category: 'WIRE', grossProfit: 99000, realistic: null, bought: null, couldBuy: null },
    { custId: at(8), name: 'Gear Account', category: 'GEAR', grossProfit: 88000, realistic: null, bought: null, couldBuy: null },
    { custId: at(9), name: 'Nothing Account', category: 'Lighting', grossProfit: 0, realistic: null, bought: null, couldBuy: null },
  ];
}

class WithOpportunities extends MockDataProvider {
  override async listOpportunityGroups(): Promise<string[]> {
    return [...new Set(rows([1]).map((r) => r.category))];
  }
  override async getGroupOpportunities(custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]> {
    return rows(custIds).filter((r) => categories.includes(r.category));
  }
}

// the live model asks which customer for a group's opportunities, the reading the words have to overturn
class AsksWhichCustomer extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    // and files "I want to sell lighting" after the list as a trade question
    if (/want to sell/i.test(req.text))
      return { ...c, intent: 'industry_knowledge', requiresClarification: false, entities: { ...c.entities, customerName: null } };
    if (/lighting|custoemrs|customers/i.test(req.text))
      return {
        ...c,
        intent: /across/i.test(req.text) ? 'portfolio' : 'clarification_required',
        portfolioView: /across/i.test(req.text) ? 'opportunity' : undefined,
        requiresClarification: !/across/i.test(req.text),
        clarificationQuestion: /across/i.test(req.text) ? null : 'Which customer would you like?',
        entities: { ...c.entities, customerName: null, productName: null },
      };
    return c;
  }
}

// a group whose name holds everyday words, as a distributor's long group names do
class WithApplications extends WithOpportunities {
  override async listOpportunityGroups(): Promise<string[]> {
    return [...(await super.listOpportunityGroups()), 'Fusible Special Application Safety Switches', 'Aluminum Service Drop Cable'];
  }
}

// the live model reads an item explainer, a general cross-sell question and a definition as research or the trade
class ReadsTheWorld extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const sku = /\bSKU\s+(.+?),/.exec(req.text)?.[1] ?? null;
    return {
      ...c,
      intent: sku ? 'research' : 'industry_knowledge',
      researchSubject: sku,
      researchNeeds: sku ? 'technical' : null,
      requiresClarification: false,
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: null, productName: null },
    };
  }
}

function pipeline(): PipelineService {
  return buildPipeline({ llm: new AsksWhichCustomer(), data: new WithOpportunities() });
}

describe('a product group named by its own code', () => {
  it('reaches LTNG from lighting and ELECT from electrical, and not GEAR from generators', () => {
    expect(codeShortens('LTNG', 'lighting')).toBe(true);
    expect(codeShortens('ELECT', 'electrical')).toBe(true);
    expect(codeShortens('WIRE', 'wire')).toBe(true);
    expect(codeShortens('GEAR', 'generators')).toBe(false);
    expect(codeShortens('MISC', 'missing')).toBe(false);
    expect(codeShortens('Lighting', 'lighting')).toBe(false);
  });

  it('reads every group holding the word as well as the code', () => {
    const names = ['Lighting', 'LTNG', 'Lighting Dimmers', 'Led Landscape Lighting', 'WIRE', 'GEAR', 'Light'];
    expect(groupsForWord(names, 'lighting').sort()).toEqual(['LTNG', 'Led Landscape Lighting', 'Lighting', 'Lighting Dimmers']);
    expect(groupsForWord(names, 'lighting dimmers')).toEqual(['Lighting Dimmers']);
  });

  it('finds the group in the words a rep used, never the opportunity words themselves', () => {
    const names = ['Lighting', 'LTNG', 'WIRE', 'MISC'];
    expect(opportunityGroupIn(names, 'What are my top lighting opportunities?', null)).toBe('Lighting');
    expect(opportunityGroupIn(names, 'Where is the biggest wire opportunity I am missing?', null)).toBe('wire');
    expect(opportunityGroupIn(['LTNG', 'WIRE'], 'Specifically for lighting I want to sell lighting', null)).toBe('lighting');
    expect(opportunityGroupIn(names, 'what opportunities am I missing across my customers', null)).toBeNull();
    expect(opportunityGroupIn(names, 'anything', 'Lighting')).toBe('Lighting');
    expect(
      opportunityGroupIn(
        ['Published Products', 'Lighting'],
        'Give me three questions I can ask a customer that can help sell Lutron vive products',
        null,
      ),
    ).toBeNull();
  });
});

describe('the wallet share whisper', () => {
  it('reads what was bought and what could be from its sentence', () => {
    const said =
      'The customer has purchased $9,008.12 over the last 24 months, but they could potentially buy $1,750,247 over the same period.';
    expect(walletShareFigures(said)).toEqual({ bought: 9008.12, couldBuy: 1750247 });
    expect(walletShareFigures('nothing here')).toEqual({ bought: null, couldBuy: null });
    // the database hands back only the two pieces of the sentence holding the figures
    const cut = 'purchased $30,935 over the last 24 months potentially buy $1,520,489. We should review their';
    expect(walletShareFigures(cut)).toEqual({ bought: 30935, couldBuy: 1520489 });
  });

  it('ranks the groups asked by gross profit and drops an opportunity worth nothing', () => {
    const ranked = rankOpportunities(rows([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), ['Lighting', 'LTNG']);
    expect(ranked.map((r) => r.grossProfit)).toEqual([9000, 8000, 7000, 6000, 5000, 4000, 3000]);
  });
});

describe('lighting opportunities across the book', () => {
  it('answers the group asked, by gross profit, where the model asked which customer', async () => {
    const r = await pipeline().run('p07', scopeFromToken('dana'), 'What are my top lighting opportunities?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('portfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('Lit Account 1');
    expect(written).not.toContain('Wire Account');
    expect(written).not.toContain('Gear Account');
    expect(written.indexOf('Lit Account 1')).toBeLessThan(written.indexOf('Lit Account 2'));
  });

  it('leads with the one and why where the biggest one is asked for, and says only that one out loud', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const list = await p.run('p09', s, 'What are my top lighting opportunities?', 'c1');
    const r = await p.run('p09', s, "What's the biggest lighting opportunity I'm missing?", 'c2');
    expect(r.outcome).toBe('answered');
    const written = r.answer?.written ?? '';
    expect(written).not.toBe(list.answer?.written);
    expect(written.startsWith('**The biggest:** Lit Account 1')).toBe(true);
    expect(written).toContain('$9,000 in gross profit');
    expect(written).toContain("They've bought $1,000 of Lighting over the last 24 months and could buy $50,000 in the same 24 months.");
    expect(written).toContain('Lit Account 2');
    expect(r.answer?.spoken.startsWith('The biggest is Lit Account 1')).toBe(true);
    expect(r.answer?.spoken).not.toContain('Lit Account 2');
    expect(r.spans.some((sp) => sp.stage === 'validate' && sp.status === 'fallback')).toBe(false);
  });

  it('keeps the list for the top opportunities, plural', async () => {
    const r = await pipeline().run('p10', scopeFromToken('dana'), 'What are my top lighting opportunities?', 'c1');
    expect(r.answer?.written).not.toContain('The biggest');
    expect(asksForTheBiggest('what are my top lighting opportunities')).toBe(false);
    expect(asksForTheBiggest("what's the biggest lighting opportunity I'm missing")).toBe(true);
    expect(asksForTheBiggest('who is my single largest customer')).toBe(true);
    expect(asksForTheBiggest('the top 5 lighting opportunities')).toBe(false);
  });

  it('keeps lighting for "across all customers" next, misspelled or not, and for lighting said again', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('p08', s, 'What are my top lighting opportunities?', 'c1');
    const across = await p.run('p08', s, 'Across all custoemrs', 'c2');
    expect(across.answer?.written).toContain('Lit Account 1');
    expect(across.answer?.written).not.toContain('Wire Account');
    const again = await p.run('p08', s, 'Specifically for lighting I want to sell lighting', 'c3');
    expect(again.outcome).toBe('answered');
    expect(again.answer?.written).toContain('Lit Account 1');
    const andAgain = await p.run('p08', s, 'across all customers', 'c4');
    expect(andAgain.answer?.written).toContain('Lit Account 1');
  });

  it('reads on to the next five when asked for more', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('more', s, 'What are my top lighting opportunities?', 'c1');
    const more = await p.run('more', s, 'more', 'c2');
    expect(more.answer?.written).toContain('Lit Account 6');
    expect(more.answer?.written).toContain('Lit Account 7');
    expect(more.answer?.written).not.toContain('Lit Account 1 ');
  });

  it('does not keep the group once the rep has moved on', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('moved', s, 'What are my top lighting opportunities?', 'c1');
    await p.run('moved', s, 'Brief me on Williams Collective', 'c2');
    const across = await p.run('moved', s, 'across all customers', 'c3');
    expect(across.answer?.written ?? '').not.toContain('Lit Account');
  });

  it('leaves a group asked about to the account in play unless the words point at the book', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('inplay', s, 'Brief me on Williams Collective', 'c1');
    const theirs = await p.run('inplay', s, 'any lighting opportunities?', 'c2');
    expect(theirs.answer?.written ?? '').not.toContain('Lit Account');
    const book = await p.run('inplay', s, 'What are my top lighting opportunities?', 'c3');
    expect(book.answer?.written).toContain('Lit Account 1');
  });

  it('answers which customers to sell a group to across the book, with an account in play', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('which', s, 'Brief me on Williams Collective', 'c1');
    const r = await p.run('which', s, 'Which customers should I sell lighting to?', 'c2');
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.written).toContain('Lit Account 1');
    expect(r.answer?.written).not.toContain('Wire Account');
  });

  it.each([
    'Give me three questions I can ask a customer to surface a lighting opportunity',
    "I'd like to sell lighting control. How would I go about that?",
    'What should I ask a customer to sell more lighting across my accounts?',
  ])('leaves "%s" to the trade rather than ranking the book', async (asked) => {
    const r = await pipeline().run(`how-${asked.length}`, scopeFromToken('dana'), asked, 'c1');
    expect(r.answer?.written ?? '').not.toContain('Lit Account');
    expect(
      r.spans.some((sp) => sp.stage === 'classify' && (sp.detail ?? '').includes('read from the words as their wallet share whispers')),
    ).toBe(false);
  });

  it.each([
    'For SKU Acme AB-123, explain what the item is, how it functions in real world applications, why customers might buy it, and how I can sell its features.',
    'A contractor is buying contactors but no lighting from us. Give a practical cross-sell plan. Clearly separate account-data facts from general product knowledge.',
    'Explain the difference between a sale-drop opportunity and a cross-sell opportunity in plain language. Do not invent customer figures.',
  ])('leaves "%s", read as the world, to the world when customers are only talked about', async (asked) => {
    const r = await buildPipeline({ llm: new ReadsTheWorld(), data: new WithApplications() }).run(
      `world-${asked.length}`,
      scopeFromToken('dana'),
      asked,
      'c1',
    );
    expect(r.intent).not.toBe('portfolio');
    expect(r.answer?.written ?? '').not.toContain('Lit Account');
  });

  it('still ranks the book for a group when a question read as the world points at their own customers', async () => {
    const r = await buildPipeline({ llm: new ReadsTheWorld(), data: new WithApplications() }).run(
      'world-mine',
      scopeFromToken('dana'),
      'Which of my customers could I sell lighting to?',
      'c1',
    );
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.written).toContain('Lit Account 1');
  });

  it.each([
    'I want to sell lighting control. Which manufacturers should I lead with?',
    'Give me manufacturers who sell lighting control products?',
  ])('leaves "%s" to the makers after the book was ranked for lighting', async (asked) => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const id = `maker-${asked.length}`;
    await p.run(id, s, 'Brief me on Williams Collective', 'c1');
    const ranked = await p.run(id, s, 'Which customers should I sell lighting to?', 'c2');
    expect(ranked.answer?.written).toContain('Lit Account 1');
    const r = await p.run(id, s, asked, 'c3');
    expect(
      r.spans.some((sp) => sp.stage === 'classify' && (sp.detail ?? '').includes('read from the words as their wallet share whispers')),
    ).toBe(false);
  });
});

describe('makers asked straight after a group ranked across the book', () => {
  const said = (r: { spans: { stage: string; detail?: string }[] }, words: string): boolean =>
    r.spans.some((sp) => (sp.detail ?? '').toLowerCase().includes(words.toLowerCase()));

  it("asks the trade for that group's makers, with no account in play", async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const ranked = await p.run('makers', s, 'What are my top lighting opportunities?', 'c1');
    expect(ranked.answer?.written).toContain('Lit Account 1');
    const r = await p.run('makers', s, 'Which manufacturers should I lead with?', 'c2');
    expect(said(r, 'Which makers are known in the trade for lighting')).toBe(true);
    expect(r.answer?.written ?? '').not.toContain('Lit Account');
  });

  it('leaves makers asked for another group to that group', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('makers2', s, 'What are my top lighting opportunities?', 'c1');
    const r = await p.run('makers2', s, 'Which manufacturers should I lead with for motors?', 'c2');
    expect(said(r, 'Which makers are known in the trade for lighting')).toBe(false);
  });

  it('leaves makers asked with nothing ranked before to the trade as asked', async () => {
    const r = await pipeline().run('makers3', scopeFromToken('dana'), 'Which manufacturers should I lead with?', 'c1');
    expect(said(r, 'Which makers are known in the trade for')).toBe(false);
  });
});

describe('whispers asked for a group they hold none of', () => {
  it('says there are none for it, then gives the largest whispers of every kind across the book', async () => {
    const r = await pipeline().run('nogroup', scopeFromToken('dana'), 'What whispers do I have for Telecommunications?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.written).toMatch(
      /^There are no Telecommunications whispers across your accounts, since that isn't one of the product groups in your data\./,
    );
    expect(r.answer?.written).not.toContain('Lit Account');
  });

  it('says a company that is neither a group nor one of their accounts is not among their accounts, and offers the published record', async () => {
    const r = await pipeline().run('company', scopeFromToken('dana'), 'data whispers on dataone construction llc', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(
      "I can't find Dataone Construction LLC among your accounts. Do you want me to look up what's published about it?",
    );
    expect(r.clarificationOptions).toEqual(['What can you find published about Dataone Construction LLC?']);
    expect(`${r.clarificationQuestion} ${r.answer?.written ?? ''}`).not.toContain('product groups');
  });

  it('takes a name spelt near one of their accounts for that account, not a group', async () => {
    class NamesIt extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]) {
        const c = await super.classify(req);
        return { ...c, intent: 'operations' as const, entities: { ...c.entities, customerName: 'Hollis Partner' } };
      }
    }
    const r = await buildPipeline({ llm: new NamesIt() }).run(
      'near',
      scopeFromToken('dana'),
      'top 3 quotation whispers on Hollis Partner',
      'c1',
    );
    expect(r.answer?.written ?? '').not.toMatch(/product groups in your data|your plan for the week/);
    expect([r.resolvedCustomerName, ...r.clarificationOptions].join(' | ')).toContain('Hollis Partners');
  });

  it.each([
    ['dataone construction llc', true],
    ['Acme Widgets Inc', true],
    ['Nova Energy Group', true],
    ['Telecommunications', false],
    ['fire alarm', false],
    ['Fire Alarm Systems', false],
    ['Plumbing Supplies', false],
  ])('reads whether the words a whispers question ends on are a company: %s', (words, company) => {
    expect(endsOnACompany(words)).toBe(company);
  });

  it('still answers a group they hold', async () => {
    const r = await pipeline().run('lit', scopeFromToken('dana'), 'What whispers do I have for Lighting?', 'c1');
    expect(r.answer?.written).toContain('Lit Account 1');
    expect(r.answer?.written).not.toContain('There are no');
  });

  it('leaves an account named to its own answer', async () => {
    const r = await pipeline().run('acct', scopeFromToken('dana'), 'What whispers do I have for Williams Collective?', 'c1');
    expect(r.answer?.written ?? '').not.toContain('There are no Williams Collective whispers');
  });

  it.each([
    ['What whispers do I have for Telecommunications?', 'Telecommunications'],
    ['any opportunities in fire alarm', 'fire alarm'],
    ['what whispers do I have for this week', null],
    ['whispers for my accounts', null],
    ['what pricing whispers are there for pricing', null],
    ['what opportunities do I have', null],
  ])('reads the group a whispers question ends on: %s', (text, group) => {
    expect(groupAskedFor(text)).toBe(group);
  });
});
