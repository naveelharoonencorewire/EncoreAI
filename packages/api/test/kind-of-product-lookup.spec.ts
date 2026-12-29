import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { aKindOfProduct } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the model can send a trade question to a published lookup with a kind of product as its subject, which a part-name match then takes for an account

class LooksUp extends FakeLlmProvider {
  constructor(private readonly subject: string) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'research',
      requiresClarification: false,
      alsoAsked: [],
      researchSubject: this.subject,
      researchNeeds: 'technical',
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }
}

function counting(): { research: ResearchProvider; looks: string[] } {
  const looks: string[] = [];
  const research: ResearchProvider = {
    look: async (req) => {
      looks.push(req.subject);
      return { findings: [], message: null };
    },
    explain: async () => null,
  };
  return { research, looks };
}

describe('a kind of product as the subject of a lookup', () => {
  it('is answered from the trade, never searched for as a name', async () => {
    const { research, looks } = counting();
    const p = pipeline({ classifierLlm: new LooksUp('cable'), research });
    const r = await p.run(
      randomUUID(),
      scopeFromToken('dana'),
      'what cable should I quote for a direct burial run to a pump in Ontario',
      'c1',
    );
    expect(looks).toEqual([]);
    expect(r.outcome).toBe('answered');
    expect(r.spans.some((s) => (s.detail ?? '').includes('"cable" is a kind of product in the words rather than a name'))).toBe(true);
  });

  it('still searches for a subject the rep wrote as a name', async () => {
    const { research, looks } = counting();
    const p = pipeline({ classifierLlm: new LooksUp('Cable Systems'), research });
    await p.run(randomUUID(), scopeFromToken('dana'), 'what do you know about Cable Systems', 'c1');
    expect(looks).toEqual(['Cable Systems']);
  });
});

describe('what is a kind of product', () => {
  it('is trade words written in lower case in the question', () => {
    expect(aKindOfProduct('cable', 'what cable should I quote')).toBe(true);
    expect(aKindOfProduct('direct burial cable', 'what direct burial cable do I need')).toBe(false);
    expect(aKindOfProduct('outdoor wire', 'what outdoor wire should I use')).toBe(false);
    expect(aKindOfProduct('electrical wire', 'a customer needs electrical wire')).toBe(true);
    expect(aKindOfProduct('Cable', 'what does Cable buy')).toBe(false);
    expect(aKindOfProduct('Cable Systems', 'tell me about Cable Systems')).toBe(false);
    expect(aKindOfProduct('', 'cable')).toBe(false);
  });
});
