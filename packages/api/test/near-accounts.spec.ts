import { describe, it, expect } from 'vitest';
import { optionName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { NearAccountsInput } from '../src/llm/llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CUSTOMERS } from '../src/data/mock/mock-fixtures';
import type { CustomerRecord } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { nearAccountsFrom, theBranchTyped } from '../src/resolution/near-accounts';
import { pipeline } from './support/pipeline';

// the book's names are abbreviated with a branch and a town, so a name typed in full, or with the wrong branch, is narrowed by the small model and asked back

const TOWNS = ['MAPLETON, TN', 'BRISTOW, AL', 'KNOXVILLE, TN', 'ORCHARD, AL', 'FAIRVIEW, TN', 'GLENWOOD, AL', 'HOLLIS, TN', 'IVYDALE, AL'];
const BRANCH = (n: number): string => `LAKESIDE ELEC SPLY BR-${n}, ${TOWNS[n - 1]}`;

// the three fixture accounts become the first branches and five more are added, so the book holds eight of one name
const EXTRA = TOWNS.slice(3).map((_, i) => 9001 + i);

class Branches extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const own = (await super.listCustomers(ids)).map((c, i) => ({ ...c, name: BRANCH(i + 1), aliases: [] }));
    const more = EXTRA.filter((id) => ids.includes(id)).map((id, i) => ({
      ...own[0],
      custId: id,
      accountNumber: null,
      name: BRANCH(own.length + i + 1),
    }));
    return [...own, ...more];
  }
}

class Reads extends FakeLlmProvider {
  readonly handed: NearAccountsInput[] = [];
  constructor(private readonly meant: string[]) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const named = /^brief me on /i.test(req.text) ? req.text.replace(/^brief me on /i, '') : null;
    if (!named) return c;
    return { ...c, intent: 'customer_briefing', requiresClarification: false, entities: { ...c.entities, customerName: named } };
  }
  async nearAccounts(input: NearAccountsInput): Promise<string[]> {
    this.handed.push(input);
    return nearAccountsFrom(JSON.stringify({ names: this.meant }), input.names);
  }
}

const s = { ...scopeFromToken('dana'), custIds: [...CUSTOMERS.map((c) => c.custId), ...EXTRA] };

describe('a typed name the code matches with too many of their accounts', () => {
  it('offers the ones the small model reads as meant, by name', async () => {
    const llm = new Reads([BRANCH(3), BRANCH(8)]);
    const p = pipeline({ llm, data: new Branches() });
    const r = await p.run('near', s, 'brief me on Lakeside Elec Sply BR-9', 'n1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions.map(optionName)).toEqual([BRANCH(3), BRANCH(8)]);
    expect(r.clarificationQuestion).toMatch(/^Which one - /);
    expect(llm.handed[0].names).toHaveLength(TOWNS.length);
  });

  it('still asks for more of the name when the model reads none of them as meant', async () => {
    const p = pipeline({ llm: new Reads([]), data: new Branches() });
    const r = await p.run('near', s, 'brief me on Lakeside Elec Sply BR-9', 'n1');
    expect(r.clarificationQuestion).toBe(`${TOWNS.length} of your accounts match that. Give me more of the name and I'll narrow it down.`);
  });
});

describe('a name typed on its own that the code matches with too many of their accounts', () => {
  const bare = 'Lakeside Elec Sply BR-17';

  // the live classifier reads a bare name it can't place as a topic question about that name, with no account named
  class AsksTheTopic extends Reads {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
      const c = await super.classify(req);
      if (req.text !== bare) return c;
      return {
        ...c,
        intent: 'clarification_required',
        requiresClarification: true,
        entities: { ...c.entities, customerName: null },
        clarificationQuestion: `What would you like to know about ${bare}?`,
      };
    }
  }

  it('offers the branches the small model and the typed number point at, ahead of the topic question', async () => {
    const p = pipeline({ llm: new AsksTheTopic([BRANCH(3), BRANCH(8)]), data: new Branches() });
    const r = await p.run('near', s, bare, 'n1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toMatch(/^Which one - /);
    expect(r.clarificationOptions.map(optionName)).toEqual([BRANCH(7), BRANCH(1), BRANCH(3), BRANCH(8)]);
  });

  it('asks what to look at for the branch picked', async () => {
    const p = pipeline({ llm: new AsksTheTopic([BRANCH(3), BRANCH(8)]), data: new Branches() });
    await p.run('near', s, bare, 'n1');
    const r = await p.run('near', s, BRANCH(7), 'n2');
    expect(r.clarificationQuestion).toBe(`What would you like to know about ${BRANCH(7)}?`);
    expect(r.clarificationOptions).toContain('Briefing');
  });

  it("keeps the classifier's question when the small model reads none of them as meant", async () => {
    const p = pipeline({ llm: new AsksTheTopic([]), data: new Branches() });
    const r = await p.run('near', s, bare, 'n1');
    expect(r.clarificationQuestion).toBe(`What would you like to know about ${bare}?`);
  });
});

describe('a typed name the code matches with none of their accounts', () => {
  const typed = 'Lakeside Electric Supply Knoxville';

  it('offers what the small model reads as meant before the web', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3)]), data: new Branches() });
    const r = await p.run('near', s, `brief me on ${typed}`, 'n1');
    expect(r.outcome).toBe('clarify');
    const [offered, web] = r.clarificationOptions;
    expect(r.clarificationQuestion).toBe(
      `I can't find ${typed} in your accounts. Did you mean ${offered}? If not, I can look them up on the web.`,
    );
    expect([optionName(offered), web]).toEqual([BRANCH(3), 'Search the web']);
  });

  it('offers the branch whose number was typed alone, where the model reads its neighbours as meant too', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3), BRANCH(1), BRANCH(5)]), data: new Branches() });
    const r = await p.run('near', s, 'brief me on Lakeside Electric Supply BR-3', 'n1');
    expect(r.clarificationOptions.map(optionName)).toEqual([BRANCH(3), 'Search the web']);
  });

  it('keeps every branch the model reads as meant when no number was typed, or no branch of theirs is within a slip of it', async () => {
    for (const typedName of [typed, 'Lakeside Electric Supply BR-90']) {
      const p = pipeline({ llm: new Reads([BRANCH(3), BRANCH(1)]), data: new Branches() });
      const r = await p.run('near', s, `brief me on ${typedName}`, 'n1');
      expect(r.clarificationOptions.map(optionName).slice(0, 2)).toEqual([BRANCH(3), BRANCH(1)]);
    }
  });

  it('offers the branch whose number was typed when the model left it out of its picks', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3), BRANCH(1)]), data: new Branches() });
    const r = await p.run('near', s, 'brief me on Lakeside Electric Supply BR-7', 'n1');
    expect(r.clarificationOptions.map(optionName)).toEqual([BRANCH(7), 'Search the web']);
  });

  it('puts the branches a slip of the typed number away first, closest first, when none carries that number', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3), BRANCH(8)]), data: new Branches() });
    const r = await p.run('near', s, 'brief me on Lakeside Electric Supply BR-17', 'n1');
    expect(r.clarificationOptions.map(optionName)).toEqual([BRANCH(7), BRANCH(1), BRANCH(3), BRANCH(8), 'Search the web']);
  });

  it('answers about the account on a yes', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3)]), data: new Branches() });
    await p.run('near', s, `brief me on ${typed}`, 'n1');
    const r = await p.run('near', s, 'yes', 'n2');
    expect(r.resolvedCustomerName).toBe(BRANCH(3));
  });

  it('looks the name up on the web when that is picked instead', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3)]), data: new Branches() });
    await p.run('near', s, `brief me on ${typed}`, 'n1');
    const r = await p.run('near', s, 'Search the web', 'n2');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.written ?? '').toMatch(new RegExp(`^${typed} isn't one of your accounts`));
  });

  it('keeps the web on offer when a yes to several names is asked again', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3), BRANCH(8)]), data: new Branches() });
    await p.run('near', s, `brief me on ${typed}`, 'n1');
    const again = await p.run('near', s, 'yes', 'n2');
    expect(again.outcome).toBe('clarify');
    expect(again.clarificationOptions.map(optionName)).toEqual([BRANCH(3), BRANCH(8), 'Search the web']);
    const r = await p.run('near', s, 'Search the web', 'n3');
    expect(r.answer?.written ?? '').toMatch(new RegExp(`^${typed} isn't one of your accounts`));
  });

  it('answers the question first asked when one is picked after a yes to several', async () => {
    // the live classifier reads a yes with the held question in view, so it comes back with that question's intent
    class ReadsYes extends Reads {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return req.text === 'yes' ? { ...c, intent: 'customer_briefing', requiresClarification: false } : c;
      }
    }
    const p = pipeline({ llm: new ReadsYes([BRANCH(3), BRANCH(8)]), data: new Branches() });
    await p.run('near', s, `brief me on ${typed}`, 'n1');
    await p.run('near', s, 'yes', 'n2');
    const r = await p.run('near', s, BRANCH(3), 'n3');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe(BRANCH(3));
  });

  it('asks about the web alone when the model reads none of their names as meant', async () => {
    const p = pipeline({ llm: new Reads([]), data: new Branches() });
    const r = await p.run('near', s, `brief me on ${typed}`, 'n1');
    expect(r.clarificationQuestion).toBe(`I can't find ${typed} in your accounts. Shall I look them up on the web?`);
  });

  it('offers nothing the model picks whose first word is not the typed one or a slip of it', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3)]), data: new Branches() });
    const r = await p.run('near', s, 'brief me on Lantern Fittings', 'n1');
    expect(r.clarificationQuestion).toBe("I can't find Lantern Fittings in your accounts. Shall I look them up on the web?");
  });

  it('still offers a pick whose first word is a slip of the typed one', async () => {
    const p = pipeline({ llm: new Reads([BRANCH(3)]), data: new Branches() });
    const r = await p.run('near', s, 'brief me on Lakesid Electric Supply', 'n1');
    expect(r.clarificationOptions.map(optionName)).toEqual([BRANCH(3), 'Search the web']);
  });
});

describe('the branch number typed, read against the book', () => {
  const named = (...names: string[]) => names.map((name) => ({ name }));

  it('puts a branch one digit off first, from the company the model picked, and never another company carrying the number', () => {
    const picks = named('INLINE ELEC SPLY BR-18, A', 'INLINE ELEC SPLY BR-31, B', 'INLINE ELEC SPLY BR-16, C');
    const book = [...named('INLINE PLUMBING BR-37, D', 'INLINE ELEC SPLY BR-34, KNOXVILLE, TN', 'INLINE ELEC SPLY BR-12, E'), ...picks];
    expect(theBranchTyped('Inline Elec Sply BR-37', picks, book).map((c) => c.name)).toEqual([
      'INLINE ELEC SPLY BR-34, KNOXVILLE, TN',
      'INLINE ELEC SPLY BR-31, B',
      'INLINE ELEC SPLY BR-18, A',
      'INLINE ELEC SPLY BR-16, C',
    ]);
  });
});

describe('what the small model hands back', () => {
  it('keeps only names on the list, as listed, and no more than six', () => {
    const names = ['ALPHA ONE', 'ALPHA TWO', 'A3', 'A4', 'A5', 'A6', 'A7'];
    expect(nearAccountsFrom(JSON.stringify({ names: ['alpha two', 'ALPHA NINE', 'ALPHA ONE'] }), names)).toEqual([
      'ALPHA TWO',
      'ALPHA ONE',
    ]);
    expect(nearAccountsFrom(JSON.stringify({ names: names.slice().reverse() }), names)).toHaveLength(6);
    expect(nearAccountsFrom('not json', names)).toEqual([]);
  });
});
