import { describe, expect, it } from 'vitest';
import { nameTheAnswerGave, namesInTheWords } from '@nudge/shared';

// a maker whose name ends on a letter, as Square D does, is held whole as who "them" means next, never as the word before the letter

const ANSWER =
  'A Square D breaker does not have one universal interrupting rating:\n\n- Standard QO: 10 kAIC\n- QO-VH: 22 kAIC\n\nSchneider Electric states that the exact interrupting rating appears on the breaker face. (se.com)';

describe('the name an answer gives a maker typed in lower case', () => {
  it('is Square D, not Square', () => {
    expect(nameTheAnswerGave('Square D breaker', ANSWER)).toBe('Square D');
  });

  it("leaves a rep's own words read as before", () => {
    expect(namesInTheWords('How is Harbor Electric D doing?')).toEqual(['Harbor Electric']);
    expect(namesInTheWords('So we met Harbor Electric I think')).toEqual(['Harbor Electric']);
  });

  it('never runs on into a pronoun or an article', () => {
    expect(namesInTheWords('Then Square D I would say', true)).toEqual(['Square D']);
    expect(namesInTheWords('Then Square A unit', true)).toEqual(['Square']);
  });
});
