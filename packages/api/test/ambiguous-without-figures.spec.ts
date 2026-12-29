import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, GeneratedAnswer, IntentName, PermissionScope } from '@nudge/shared';
import { CLARIFY_MAX, clarifyQuestion, ownAccountWithoutFigures, webLookupQuestion } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a name several of the rep's accounts without figures share is still theirs, so it's never profiled as outside the book or asked about on the web

const HELD: CustomerRecord[] = [
  { custId: 9201, name: 'QUILLON SERVICES', customerType: 'CONTRACTOR', aliases: [] },
  { custId: 9202, name: 'QUILLON FACILITY SERVICES', customerType: 'CONTRACTOR', aliases: [] },
  { custId: 9203, name: 'QUILLON GOVERNMENT SERVICES', customerType: 'CONTRACTOR', aliases: [] },
];

// past the most an offer lists, so no one account is named back
const MANY: CustomerRecord[] = Array.from({ length: CLARIFY_MAX + 1 }, (_, i) => ({
  custId: 9301 + i,
  name: `QUILLON BRANCH ${i + 1}`,
  customerType: 'CONTRACTOR',
  aliases: [],
}));

class WithoutFigures extends MockDataProvider {
  constructor(private readonly held: CustomerRecord[] = HELD) {
    super();
  }
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    const listed = await super.listCustomers(ids);
    return [...listed, ...this.held.filter((c) => ids.includes(c.custId))];
  }
}

// the live model reads "tell me about Quillon" as research, which the offline fake does not
class ReadingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  constructor(
    private readonly subject: string,
    private readonly intent: IntentName,
  ) {}
  async classify(input: ClassifyInput): Promise<Classification> {
    if (!input.text.toLowerCase().includes(this.subject.toLowerCase())) return this.inner.classify(input);
    return {
      intent: this.intent,
      confidence: 0.9,
      candidateIntents: [this.intent],
      recommendedTool: null,
      entities: { customerName: this.subject },
      researchSubject: this.intent === 'research' ? this.subject : null,
      researchNeeds: this.intent === 'research' ? 'background' : null,
    } as unknown as Classification;
  }
  industry: LlmProvider['industry'] = (q) => this.inner.industry(q);
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  recommend: LlmProvider['recommend'] = (i) => this.inner.recommend(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
}

const dana = scopeFromToken('dana');
const scope: PermissionScope = { ...dana, unansweredCustIds: [...(dana.unansweredCustIds ?? []), ...HELD.map((c) => c.custId)] };

describe('a name shared only by accounts of theirs without figures', () => {
  it('asks which account, never the web, and never says it is outside the book', async () => {
    const r = await pipeline({ llm: new ReadingLlm('Quillon', 'research'), data: new WithoutFigures() }).run(
      randomUUID(),
      scope,
      'Tell me about Quillon',
      'c1',
    );
    const said = `${r.clarificationQuestion ?? ''} ${r.answer?.written ?? ''}`;
    expect(said).not.toContain("isn't one of your accounts");
    expect(said).not.toContain(webLookupQuestion('Quillon'));
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions.map((o) => o.replace(/ \(.*\)$/, ''))).toEqual(HELD.map((c) => c.name));
  });

  it('answers the account picked from what is published under the line saying no figures are held', async () => {
    const state = new ConversationStateStore();
    const p = pipeline({ llm: new ReadingLlm('Quillon', 'research'), data: new WithoutFigures(), state });
    const session = randomUUID();
    await p.run(session, scope, 'Tell me about Quillon', 'c1');
    const r = await p.run(session, scope, 'QUILLON FACILITY SERVICES', 'c2');
    expect(r.outcome).not.toBe('clarify');
    const lead = ownAccountWithoutFigures('QUILLON FACILITY SERVICES');
    expect(r.answer?.written.startsWith(lead)).toBe(true);
  });

  it('asks for more of the name, never the web, when more accounts share it than an offer lists', async () => {
    const many: PermissionScope = { ...dana, unansweredCustIds: [...(dana.unansweredCustIds ?? []), ...MANY.map((c) => c.custId)] };
    const p = pipeline({ llm: new ReadingLlm('Quillon', 'research'), data: new WithoutFigures(MANY) });
    const r = await p.run(randomUUID(), many, 'Tell me about Quillon', 'c1');
    const said = `${r.clarificationQuestion ?? ''} ${r.answer?.written ?? ''}`;
    expect(said).not.toContain("isn't one of your accounts");
    expect(said).not.toContain(webLookupQuestion('Quillon'));
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(clarifyQuestion([], MANY.length));
    expect(r.clarificationOptions).toEqual([]);
  });

  it('is not profiled as outside the book when the question reads as the trade', async () => {
    const r = await pipeline({ llm: new ReadingLlm('Quillon', 'industry_knowledge'), data: new WithoutFigures() }).run(
      randomUUID(),
      scope,
      'What does Quillon do?',
      'c1',
    );
    const said = `${r.clarificationQuestion ?? ''} ${r.answer?.written ?? ''}`;
    expect(said).not.toContain("isn't one of your accounts");
    expect(said).not.toContain(webLookupQuestion('Quillon'));
  });
});
