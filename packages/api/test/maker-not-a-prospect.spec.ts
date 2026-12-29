import { describe, it, expect } from 'vitest';
import { makerWordsIn, namesAMaker } from '@nudge/shared';
import type { Classification, IndustryDraft } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { namesAMakerTheOtherLacks } from '../src/research/research-store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a maker whose site is a parent's is known by its own name, so a trade answer about SolaHD never makes it the company "them" means

const ACCOUNT = 'Williams Collective';
const scope = scopeFromToken('dana');

class AsksTheTrade extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text.includes(ACCOUNT)) return c;
    return {
      ...c,
      intent: 'industry_knowledge',
      requiresClarification: false,
      alsoAsked: [],
      researchSubject: 'sola hd',
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }

  override async industry(question: string): Promise<IndustryDraft> {
    if (!/sola/i.test(question)) return super.industry(question);
    const said = 'Panel builders buy SolaHD for DC power supplies, and SolaHD also makes power conditioners and surge protection.';
    return { spoken: said, written: said };
  }
}

describe('a maker known only by its own name', () => {
  it('is a maker however a rep spaces it, and trade words alone name none', () => {
    expect(namesAMaker('SolaHD')).toBe(true);
    expect(namesAMaker('Sola HD')).toBe(true);
    expect(namesAMaker('tell me about the products sola hd sell')).toBe(true);
    expect(namesAMaker('Schneider Electric breakers')).toBe(true);
    expect(namesAMaker('TE Connectivity')).toBe(true);
    expect(namesAMaker('NSi Industries')).toBe(true);
    expect(namesAMaker('power supplies')).toBe(false);
    expect(namesAMaker('industrial electric supply')).toBe(false);
    expect(namesAMaker('Shelton Enterprises')).toBe(false);
  });

  it('is one maker however it is spaced, and still differs from another', () => {
    expect(makerWordsIn('Sola HD SCP-X')).toEqual(['solahd']);
    expect(namesAMakerTheOtherLacks('SolaHD SCP-X', 'Sola HD SCP-X')).toBe(false);
    expect(namesAMakerTheOtherLacks('Sola HD SCP-X', 'SolaHD SCP-X')).toBe(false);
    expect(namesAMakerTheOtherLacks('Schneider Electric breakers', 'Sola HD breakers')).toBe(true);
  });

  it('is never held as the company outside the book after a trade answer about it', async () => {
    const states = new ConversationStateStore();
    const p = pipeline({ llm: new AsksTheTrade(), state: states });
    await p.run('maker', scope, `How is ${ACCOUNT} doing?`, 'c1');
    expect(states.getOrCreate('maker', scope).activeCustomer?.name).toBe(ACCOUNT);
    const r = await p.run('maker', scope, 'Tell me about the products sola hd sell', 'c2');
    expect(r.intent).toBe('industry_knowledge');
    expect(r.answer?.written ?? '').not.toContain('one of your accounts');
    expect(states.getOrCreate('maker', scope).outsideCompany ?? null).toBeNull();
    expect(states.getOrCreate('maker', scope).activeCustomer?.name).toBe(ACCOUNT);
  });
});
