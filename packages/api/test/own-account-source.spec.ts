import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, GeneratedAnswer } from '@nudge/shared';
import { asksAPublicFact, asksForPublished, readSourceChoice, webLookupQuestion } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// the model can route a question naming the rep's own largest account to research while the figures for it are already held

// the offline fake reads this phrasing as a briefing where the live model reads it as research, so the branch under test is reached by hand
class ResearchingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  constructor(
    private readonly subject: string,
    private readonly source: 'web' | null = null,
  ) {}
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
      informationSource: this.source,
    } as unknown as Classification;
  }
  industry: LlmProvider['industry'] = (q) => this.inner.industry(q);
  lineForApplication: LlmProvider['lineForApplication'] = (i) => this.inner.lineForApplication(i);
  recommend: LlmProvider['recommend'] = (i) => this.inner.recommend(i);
  generate: LlmProvider['generate'] = (i): Promise<GeneratedAnswer> => this.inner.generate(i);
}

function pipeline(subject = 'Williams Collective', source: 'web' | null = null): PipelineService {
  const llm = new ResearchingLlm(subject, source);
  return buildPipeline({ llm });
}

const scope = scopeFromToken('dana');

describe('a company they hold is asked about before it is searched for', () => {
  it('offers the two readings instead of going straight to the web', async () => {
    const r = await pipeline().run('s1', scope, 'tell me about Williams Collective', randomUUID());
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toContain('is one of your accounts');
    expect(r.clarificationOptions).toEqual(['Their figures', 'What is published']);
  });

  it('answers from their own figures when that is the reply, and does not ask twice', async () => {
    const p = pipeline();
    expect((await p.run('s2', scope, 'tell me about Williams Collective', randomUUID())).outcome).toBe('clarify');

    // a one-turn test cannot see this: a reply that fills no slot, read as a fresh question, throws the original away
    const answered = await p.run('s2', scope, 'their figures', randomUUID());
    expect(answered.outcome).not.toBe('clarify');
    expect(answered.clarificationQuestion).toBeNull();
    expect(answered.intent).toBe('customer_briefing');
    expect(answered.resolvedCustomerName).toBe('Williams Collective');
  });

  it('goes to the web when that is the reply, and does not ask twice', async () => {
    const p = pipeline();
    await p.run('s3', scope, 'tell me about Williams Collective', randomUUID());
    const answered = await p.run('s3', scope, 'what is published about them', randomUUID());
    expect(answered.outcome).not.toBe('clarify');
    expect(answered.intent).toBe('research');
  });

  it('answers a new question asked instead of the choice, rather than the one held', async () => {
    const p = pipeline();
    await p.run('s6', scope, 'tell me about Williams Collective', randomUUID());
    const asked = await p.run('s6', scope, 'which of my accounts are declining', randomUUID());
    expect(asked.intent).toBe('portfolio');
  });

  it('goes to the web for a company they do not hold once the rep says yes', async () => {
    const p = pipeline('Fictional Holdings PLC');
    const asked = await p.run('s4', scope, 'tell me about Fictional Holdings PLC', randomUUID());
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe(webLookupQuestion('Fictional Holdings PLC'));
    const r = await p.run('s4', scope, 'yes', randomUUID());
    expect(r.outcome).not.toBe('clarify');
  });

  it('still offers the two readings when the model tags a plain "tell me about" as the web', async () => {
    const r = await pipeline('Williams Collective', 'web').run('s7', scope, 'tell me about Williams Collective', randomUUID());
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toContain('is one of your accounts');
    expect(r.clarificationOptions).toEqual(['Their figures', 'What is published']);
  });

  it('does not put the choice when the words ask a public fact about the company', async () => {
    const r = await pipeline('Williams Collective', 'web').run('s8', scope, 'where is Williams Collective based', randomUUID());
    expect(r.outcome).not.toBe('clarify');
  });

  it('does not put the choice when the question already named the published record', async () => {
    // asking for news about an account is not ambiguous, and the budget for asking anything at all is small
    const r = await pipeline().run('s5', scope, 'any news about Williams Collective', randomUUID());
    expect(r.outcome).not.toBe('clarify');
  });
});

describe('reading the question and the reply', () => {
  it('knows which questions have already chosen the published record', () => {
    // asked to research Amazon AWS from current public sources and combine it with their data, the rep is not asked which of the two they wanted
    for (const said of [
      'any news about them',
      'what is happening at Charter Steel',
      'latest on Hatco',
      'their certifications',
      'Research AMAZON AWS using current public sources',
    ]) {
      expect(asksForPublished(said), said).toBe(true);
    }
    for (const said of ['tell me about Greenheck', 'what can you tell me about Amada Marvel']) {
      expect(asksForPublished(said), said).toBe(false);
    }
  });

  it('knows which questions ask a public fact about the company, and which leave both readings open', () => {
    for (const said of [
      'Where are they located?',
      'Who owns them?',
      'When was the company founded?',
      'Headquarters?',
      'where is their head office',
      'who is the CEO of Hatco',
      'what is their website',
    ]) {
      expect(asksAPublicFact(said), said).toBe(true);
    }
    for (const said of ['Tell me about Nova Energy & Automation', 'tell me about Williams Collective', 'what do they buy']) {
      expect(asksAPublicFact(said), said).toBe(false);
    }
  });

  it('takes the plain answers either way', () => {
    for (const said of ['their figures', 'my numbers', 'our own data', 'the first one', 'yes please']) {
      expect(readSourceChoice(said), said).toBe('figures');
    }
    for (const said of ['what is published', 'the web one', 'the second']) {
      expect(readSourceChoice(said), said).toBe('published');
    }
  });

  it('does not treat words inside a fresh question as a source choice', () => {
    for (const said of [
      'Brief me on 4 Corners Supply before my meeting',
      'Please brief me on Hollis Partners',
      'Who should I call first?',
      'What are our largest accounts?',
      'my',
      'please',
    ]) {
      expect(readSourceChoice(said), said).toBeNull();
    }
    expect(readSourceChoice('their figures, please')).toBe('figures');
    expect(readSourceChoice('what is published about them')).toBe('published');
  });

  it('reads a reply in the words of a choice, however it is put', () => {
    for (const said of [
      'their sales figures',
      'use my sales figures',
      'show me their figures',
      'go with their numbers please',
      "let's use our own data",
      'what are their sales',
      'their figures mate',
    ]) {
      expect(readSourceChoice(said), said).toBe('figures');
    }
    for (const said of [
      'search online',
      'what is published about them',
      "what's published",
      'can you search the web',
      'look online for it',
    ]) {
      expect(readSourceChoice(said), said).toBe('published');
    }
  });

  // a new question holding "my" or "sales" was read as choosing figures, and the question asked was dropped for the one held
  it('reads a new question as a new question, not a choice', () => {
    for (const said of [
      'brief me on Acme before my meeting',
      'what is my best account',
      'what about my margin',
      'which of my customers buy the most sales',
      'how are my sales this year',
      'show me their sales last month',
    ]) {
      expect(readSourceChoice(said), said).toBeNull();
    }
  });

  it('refuses to guess when the reply names both or neither', () => {
    expect(readSourceChoice('both')).toBeNull();
    expect(readSourceChoice('the published figures')).toBeNull();
  });
});
