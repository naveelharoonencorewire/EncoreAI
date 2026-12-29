import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NOT_A_PRODUCT, productSubject } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ResearchProvider } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a maker whose prefix is also its spoken name, SOLA for SolaHD, read "Sola HD power supplies" as a category line and searched for nothing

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

describe('a maker named in words', () => {
  it('is not one of their category lines', () => {
    for (const said of ['Sola HD', 'Sola HD power supplies', 'Sola product line', 'Siem lighting']) {
      expect(productSubject(said), said).toBeNull();
    }
  });

  it('leaves a line written as their code a category, and a catalog number a product', () => {
    expect(productSubject('SOLA LOT')?.isCategory).toBe(true);
    expect(productSubject('SIEM LIGHTING')?.isCategory).toBe(true);
    expect(productSubject('SQD-ASSORTED')?.isCategory).toBe(true);
    expect(productSubject('Sola SDN5-24-100P')?.isCategory).toBe(false);
  });

  it('is looked up, never refused as a category', async () => {
    const { research, looks } = counting();
    const p = pipeline({ classifierLlm: new LooksUp('Sola HD'), research });
    const r = await p.run(randomUUID(), scopeFromToken('dana'), 'Tell me about power supplies from Sola HD', 'c1');
    expect(r.answer?.spoken ?? '').not.toContain(NOT_A_PRODUCT);
    expect(r.spans.some((s) => (s.detail ?? '').includes('is a category line'))).toBe(false);
    expect(looks.length + (r.outcome === 'answered' ? 1 : 0)).toBeGreaterThan(0);
  });
});
