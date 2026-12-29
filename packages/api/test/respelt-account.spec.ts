import { describe, it, expect } from 'vitest';
import { ownAccountChoice } from '@nudge/shared';
import type { IndustryDraft } from '@nudge/shared';
import type { StandaloneInput } from '../src/llm/llm.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the live model reads a badly misspelled account as nothing to look up, puts the one in play in the slot, and corrects the name in its rewrite only sometimes
class ReadsNothingToLookUp extends FakeLlmProvider {
  readonly traded: string[] = [];
  constructor(private readonly rewrite: string | null) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (!/^look at /i.test(req.text)) return c;
    return {
      ...c,
      intent: 'research',
      researchSubject: null,
      requiresClarification: false,
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
  async standalone({ question }: StandaloneInput): Promise<string> {
    return this.rewrite ?? question;
  }
  override async industry(question: string): Promise<IndustryDraft> {
    this.traded.push(question);
    return super.industry(question);
  }
}

async function after(
  rewrite: string | null,
  asked: string,
): Promise<{ r: Awaited<ReturnType<ReturnType<typeof pipeline>['run']>>; llm: ReadsNothingToLookUp }> {
  const llm = new ReadsNothingToLookUp(rewrite);
  const p = pipeline({ llm });
  const s = scopeFromToken('dana');
  await p.run('respelt', s, 'Brief me on Williams Collective', 'c1');
  return { r: await p.run('respelt', s, asked, 'c2'), llm };
}

describe('an account misspelled past the typo pass, with another account in play', () => {
  it('offers the account whose first word is typed whole and whose next word starts the same, and asks the trade nothing', async () => {
    const { r, llm } = await after(null, 'look at hollis pahtnahs');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toMatch(/^Did you mean Hollis Partners/);
    expect(llm.traded).toEqual([]);
  });

  it('leaves a company sharing only the first word to the trade', async () => {
    const { r, llm } = await after(null, 'look at hollis fabrication');
    expect(r.outcome).toBe('answered');
    expect(llm.traded).toHaveLength(1);
  });

  it('asks which source when only the rewrite spells the account out, and asks the trade nothing', async () => {
    const { r, llm } = await after('Look at Hollis Partners.', 'look at holis pahtnahs');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(ownAccountChoice('Hollis Partners'));
    expect(r.clarificationOptions).toEqual(['Their figures', 'What is published']);
    expect(llm.traded).toEqual([]);
  });

  it('still asks the trade when the rewrite names no account of theirs', async () => {
    const { r, llm } = await after('Look at Acme Widget Works.', 'look at acme widgit works');
    expect(r.outcome).toBe('answered');
    expect(llm.traded).toEqual(['Look at Acme Widget Works.']);
  });
});
