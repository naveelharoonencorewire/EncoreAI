import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, GeneratedAnswer, PermissionScope } from '@nudge/shared';
import { ownAccountWithoutFigures } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// an account of theirs with no figures behind it has one source to offer, so asking which one ends at "I don't hold any figures"

const NO_FIGURES: CustomerRecord = { custId: 9101, name: 'EMCOR', customerType: 'CONTRACTOR', aliases: [] };

class WithAnUnanswered extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const listed = await super.listCustomers(ids);
    return ids.includes(NO_FIGURES.custId) ? [...listed, NO_FIGURES] : listed;
  }
}

// the live model reads "tell me about EMCOR" as research, which the offline fake does not
class ResearchingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  constructor(private readonly subject: string) {}
  async classify(input: ClassifyInput): Promise<Classification> {
    if (!input.text.toLowerCase().includes(this.subject.toLowerCase())) return this.inner.classify(input);
    return {
      intent: 'research',
      confidence: 0.9,
      candidateIntents: ['research'],
      recommendedTool: null,
      entities: { customerName: this.subject },
      researchSubject: this.subject,
      researchNeeds: 'background',
    } as unknown as Classification;
  }
  industry: LlmProvider['industry'] = (q) => this.inner.industry(q);
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  recommend: LlmProvider['recommend'] = (i) => this.inner.recommend(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
}

const dana = scopeFromToken('dana');
const scope: PermissionScope = { ...dana, unansweredCustIds: [...(dana.unansweredCustIds ?? []), NO_FIGURES.custId] };

describe('an account of theirs with no figures', () => {
  it('is not asked which source, and goes to what is published under a line saying why', async () => {
    const r = await pipeline({ llm: new ResearchingLlm('EMCOR'), data: new WithAnUnanswered() }).run(
      randomUUID(),
      scope,
      'Tell me about EMCOR',
      'c1',
    );
    expect(r.outcome).not.toBe('clarify');
    expect(r.clarificationQuestion).toBeNull();
    expect(r.intent).toBe('research');
    const lead = ownAccountWithoutFigures('EMCOR');
    expect(r.answer?.written.startsWith(lead)).toBe(true);
    expect(r.answer?.spoken.startsWith(lead)).toBe(true);
  });

  it('still asks for an account whose figures are held', async () => {
    const r = await pipeline({ llm: new ResearchingLlm('Williams Collective'), data: new WithAnUnanswered() }).run(
      randomUUID(),
      scope,
      'tell me about Williams Collective',
      'c1',
    );
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(['Their figures', 'What is published']);
  });

  it('says nothing of their accounts for a company outside the book', async () => {
    const r = await pipeline({ llm: new ResearchingLlm('Fictional Holdings PLC'), data: new WithAnUnanswered() }).run(
      randomUUID(),
      scope,
      'tell me about Fictional Holdings PLC',
      'c1',
    );
    expect(r.answer?.written ?? '').not.toContain("I don't hold any figures");
  });
});
