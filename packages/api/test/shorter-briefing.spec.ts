import { describe, it, expect } from 'vitest';
import { asksForShorter, leadSentences } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const bullets = (written: string | undefined): number => (written ?? '').split('\n').filter((l) => l.trim().startsWith('- ')).length;

const SHORTER = 'Give me a more condensed version';

// the model reads the request alone as something it can't look up, so the fake has to say so too
class RefusesShorter extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text !== SHORTER) return c;
    return {
      ...c,
      intent: 'unsupported_request',
      confidence: 0.98,
      entities: { ...c.entities, customerName: null },
      recommendedTool: null,
    };
  }
}

class Condenses extends FakeLlmProvider {
  constructor(private readonly shorten: (said: string) => string) {
    super();
  }
  async condense(said: string): Promise<string> {
    return this.shorten(said);
  }
}

describe('a shorter version of the briefing just given', () => {
  it('is the same briefing in fewer lines, not a refusal', async () => {
    const p = pipeline({ classifierLlm: new RefusesShorter() });
    const first = await p.run('shorter', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    expect(first.intent).toBe('customer_briefing');
    const second = await p.run('shorter', scopeFromToken('dana'), SHORTER, 'c2');
    expect(second.outcome).toBe('answered');
    expect(second.intent).toBe('customer_briefing');
    expect(second.resolvedCustomerName).toBe('Williams Collective');
    expect(bullets(second.answer?.written)).toBeLessThanOrEqual(3);
    expect(second.answer?.written).not.toMatch(/outside what I can look up/i);
  });

  it('with nothing said before it, is no briefing', async () => {
    const p = pipeline();
    const r = await p.run('shorter-alone', scopeFromToken('dana'), 'Give me a more condensed version', 'c1');
    expect(r.tool).not.toBe('GetCustomerBriefing');
  });
});

describe('a shorter version of any other answer', () => {
  const ASKED = 'How much did Williams Collective buy in the last 12 months?';

  it('is the first sentences of what was said, not a refusal, with no model to condense it', async () => {
    const p = pipeline({ classifierLlm: new RefusesShorter() });
    const first = await p.run('said', scopeFromToken('dana'), ASKED, 'c1');
    expect(first.intent).not.toBe('customer_briefing');
    const second = await p.run('said', scopeFromToken('dana'), SHORTER, 'c2');
    expect(second.outcome).toBe('answered');
    expect(second.answer?.written).toBe(leadSentences(first.answer?.spoken ?? ''));
    expect(second.answer?.written).not.toBe('');
    expect(second.resolvedCustomerName).toBe('Williams Collective');
  });

  it("takes the model's shorter version when every figure in it was said", async () => {
    const llm = new Condenses((said) => `In short: ${leadSentences(said, 1)}`);
    const p = pipeline({ llm, classifierLlm: new RefusesShorter() });
    const first = await p.run('kept', scopeFromToken('dana'), ASKED, 'c1');
    const second = await p.run('kept', scopeFromToken('dana'), SHORTER, 'c2');
    expect(second.answer?.written).toBe(`In short: ${leadSentences(first.answer?.spoken ?? '', 1)}`);
  });

  it('serves the first sentences instead when the model adds a figure that was not said', async () => {
    const llm = new Condenses(() => 'They bought $987,654 from you this year.');
    const p = pipeline({ llm, classifierLlm: new RefusesShorter() });
    const first = await p.run('invented', scopeFromToken('dana'), ASKED, 'c1');
    const second = await p.run('invented', scopeFromToken('dana'), SHORTER, 'c2');
    expect(second.answer?.written).not.toContain('987,654');
    expect(second.answer?.written).toBe(leadSentences(first.answer?.spoken ?? ''));
  });

  it('leaves out a sentence the note cut short', () => {
    expect(leadSentences('Sales were $5. Margin held at 30%. They also bought...')).toBe('Sales were $5. Margin held at 30%.');
    expect(leadSentences('One. Two. Three.', 2)).toBe('One. Two.');
    expect(leadSentences('Cut off before it ended...')).toBe('');
  });

  it('is read from the whole message, so a question with more in it is asked as itself', () => {
    for (const asked of [
      'Give me a more condensed version',
      'can you give me a shorter version please',
      'make it shorter',
      'summarise that',
      'sum it up',
      'too long',
      'just the highlights',
    ])
      expect(asksForShorter(asked), asked).toBe(true);
    for (const asked of [
      'give me a shorter summary of their margins',
      'What should I talk to Williams Collective about?',
      'more',
      'what is the short term trend',
    ])
      expect(asksForShorter(asked), asked).toBe(false);
  });
});
