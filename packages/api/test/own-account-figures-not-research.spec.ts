import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, GeneratedAnswer } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput, LlmProvider } from '../src/llm/llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// the live model now and then reads a figure asked of one of their accounts as research about the company
class ResearchingLlm implements LlmProvider {
  private readonly inner = new FakeLlmProvider();
  constructor(private readonly subject: string) {}
  async classify(input: ClassifyInput): Promise<Classification> {
    if (!input.text.toLowerCase().includes(this.subject.toLowerCase())) return this.inner.classify(input);
    return {
      intent: 'research',
      confidence: 0.98,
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

function pipeline(subject = 'Williams Collective'): PipelineService {
  return buildPipeline({ llm: new ResearchingLlm(subject) });
}

const scope = scopeFromToken('dana');

describe('a figure asked of one of their accounts is read, not searched for', () => {
  it('answers last year sales from their figures without asking which source', async () => {
    const r = await pipeline().run('f1', scope, 'What were Williams Collective sales last year?', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('revenue_facts');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('answers an order count from their figures', async () => {
    const r = await pipeline().run('f2', scope, 'How many orders did Williams Collective place?', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('revenue_facts');
  });

  it('reads a year named from the dated figures like any sales question', async () => {
    const r = await pipeline().run('f3', scope, 'What were Williams Collective sales in 2024?', randomUUID());
    expect(r.outcome).not.toBe('clarify');
    expect(r.intent).toBe('period_sales');
  });

  it('still asks which source when the words name no figure', async () => {
    const r = await pipeline().run('f4', scope, 'tell me about Williams Collective', randomUUID());
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationOptions).toEqual(['Their figures', 'What is published']);
  });

  it('keeps the published record when the words ask for it', async () => {
    const r = await pipeline().run('f5', scope, 'any news on Williams Collective sales', randomUUID());
    expect(r.intent).toBe('research');
  });

  it('leaves a company they do not hold going to the web', async () => {
    const r = await pipeline('Fictional Holdings PLC').run('f7', scope, 'What were Fictional Holdings PLC sales last year?', randomUUID());
    expect(r.intent).toBe('research');
  });
});

describe('a briefing asked of one of their accounts is their briefing, not a source question', () => {
  it('briefs from their figures without asking which source', async () => {
    const r = await pipeline().run('b1', scope, 'Brief me on Williams Collective', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('customer_briefing');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('reads a briefing asked before a meeting the same way', async () => {
    const r = await pipeline().run('b2', scope, 'Give me a briefing on Williams Collective before my meeting', randomUUID());
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('customer_briefing');
  });

  it('keeps the published record when the briefing asks for the news', async () => {
    const r = await pipeline().run('b3', scope, 'Brief me on the latest news about Williams Collective', randomUUID());
    expect(r.intent).toBe('research');
  });

  it('leaves a briefing on a company they do not hold going to the web', async () => {
    const r = await pipeline('Fictional Holdings PLC').run('b4', scope, 'Brief me on Fictional Holdings PLC', randomUUID());
    expect(r.intent).toBe('research');
  });
});
