import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { GenerateInput } from '../src/llm/llm.provider';
import { repeatsAnAmount, withoutPartRestated } from '../src/answer/repeats';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// told one line per whisper, the writer still split one whisper over two lines and said its amount in both

const MONTHS =
  'This customer has purchased for 2 different months over the last year. Their monthly average is $88, and their largest month was $95, which represented 54% of their total sales. This account may be buying from several companies, they are a good prospect for sales growth.';
const DROP =
  'They have quarterly sales of $0 in Machine Safety. A year ago their quarterly average was $794. This difference of $794 is a 100.0% drop in sales. We should review how to regain these lost sales.';
const MOTION = 'Their purchases in Motion are $7,521, which is 61% of total purchases over the last two years.';
const w = (text: string): { text: string } => ({ text });

describe('an amount in more lines than the whispers hold it', () => {
  it('is caught where one whisper was split and restated', () => {
    const split = [
      'Lead line.',
      '- This customer has purchased for 2 different months over the last year.',
      '- Their monthly average is $88.',
      '- Their largest month was $95, which represented 54% of their total sales.',
      `- ${MONTHS.slice(MONTHS.indexOf('Their monthly'))}`,
    ].join('\n');
    expect(repeatsAnAmount(split, [w(MONTHS)])).toBe(true);
    const drop = [
      '- Their purchases in Motion are $7,521, which is 61% of total purchases over the last two years.',
      '- They have quarterly sales of $0 in Machine Safety, versus a quarterly average of $794 a year ago.',
      '- A year ago their quarterly average was $794. This difference of $794 is a 100.0% drop in sales.',
    ].join('\n');
    expect(repeatsAnAmount(drop, [w(MOTION), w(DROP)])).toBe(true);
  });

  it('is not caught where each whisper has its line, or two whispers hold the amount', () => {
    expect(repeatsAnAmount(`Lead.\n- ${MONTHS}\n- ${MOTION}\n- ${DROP}`, [w(MONTHS), w(MOTION), w(DROP)])).toBe(false);
    const both = [w('This account buys only $176 over the last two years.'), w('Their sales are $176, active in 2 months.')];
    expect(repeatsAnAmount('- They buy only $176 over two years.\n- Their sales are $176.', both)).toBe(false);
    // the lead line and a zero are never counted
    expect(repeatsAnAmount(`Worth $88 to you.\n- ${MONTHS}\n- They bought $0 in Lighting.`, [w(MONTHS), w('$0 in Lighting')])).toBe(false);
  });
});

class SaysItTwice extends FakeLlmProvider {
  override async generate(input: GenerateInput): Promise<GeneratedAnswer> {
    const base = await super.generate(input);
    const amount = input.bundle.whispers.map((x) => x.text.match(/\$[1-9][\d,]*/)?.[0]).find(Boolean);
    return amount ? { ...base, written: `${base.written}\n- Worth ${amount} to them, said again.` } : base;
  }
}

describe('a briefing whose writer says an amount twice', () => {
  it('serves the whispers as written and marks it', async () => {
    const r = await pipeline({ answerLlm: new SaysItTwice() }).run(
      'a1',
      scopeFromToken('dana'),
      'What should I talk to Williams Collective about?',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain('said again');
    expect(
      r.spans.some((s) => s.stage === 'validate' && s.status === 'fallback' && /more lines than the whispers/.test(s.detail ?? '')),
    ).toBe(true);
  });
});

const SINGLE_LINE =
  'This account has placed an excessive amount of single line item orders. They placed 1684 orders last year, which is 84% of their 2009 total orders. Their average order size was $1,844. Single line item orders can be an indicator of not being the primary source for a customer.';
const ORDERS =
  'This account has placed 2009 orders over the past year. Each order costs approximately $26.47 to fulfill. We estimate that these excessive orders costs $51,861 per year.';

describe('a line giving part of a whisper the answer then gives whole', () => {
  const draft = [
    'The main operations issue is order fragmentation.',
    '- They placed 2009 orders over the past year at about $26.47 each, and the excessive orders cost $51,861 per year.',
    '- They placed 1684 single line item orders last year, which is 84% of their 2009 total orders.',
    `- ${SINGLE_LINE}`,
  ].join('\n');

  it('is left out, and the whole whisper and every other line kept', () => {
    expect(repeatsAnAmount(draft, [w(ORDERS), w(SINGLE_LINE)])).toBe(true);
    const kept = withoutPartRestated(draft);
    expect(kept).not.toContain('- They placed 1684 single line item orders');
    expect(kept).toContain(SINGLE_LINE);
    expect(kept).toContain('$51,861');
    expect(repeatsAnAmount(kept, [w(ORDERS), w(SINGLE_LINE)])).toBe(false);
  });

  it('stays where it names what the longer line does not', () => {
    const drop = [
      '- They have quarterly sales of $0 in Machine Safety, versus a quarterly average of $794 a year ago.',
      '- A year ago their quarterly average was $794. This difference of $794 is a 100.0% drop in sales.',
    ].join('\n');
    expect(withoutPartRestated(drop)).toBe(drop);
  });
});

class GivesPartFirst extends FakeLlmProvider {
  override async generate(input: GenerateInput): Promise<GeneratedAnswer> {
    const base = await super.generate(input);
    // a percentage and a short number from a whisper holding a third, so the whole line still carries one the part line leaves out
    const whole = input.bundle.whispers.find((x) => /\d%/.test(x.text) && (x.text.match(/\d[\d,.]*\d|\d/g) ?? []).length >= 3);
    if (!whole) return base;
    const pct = whole.text.match(/\d+(?:\.\d+)?%/)![0];
    const short = (whole.text.match(/\b\d{1,2}\b(?!\.\d|%)/g) ?? [])[0];
    if (!short) return base;
    return { ...base, written: `${base.written.split('\n')[0]}\n- In short ${pct} over ${short} months.\n- ${whole.text}` };
  }
}

describe('a feed answer whose writer gives part of a whisper before the whole of it', () => {
  it('serves the answer without the part line, with no fallback', async () => {
    const r = await pipeline({ answerLlm: new GivesPartFirst() }).run(
      'p1',
      scopeFromToken('dana'),
      'What should I talk to Williams Collective about?',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain('In short');
    expect(r.spans.some((s) => s.stage === 'validate' && /part of a whisper/.test(s.detail ?? ''))).toBe(true);
    expect(r.spans.some((s) => s.stage === 'validate' && s.status === 'fallback')).toBe(false);
  });
});
