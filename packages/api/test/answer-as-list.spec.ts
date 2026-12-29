import { describe, expect, it } from 'vitest';
import { withoutBareBacking } from '../src/llm/openai-llm.provider';

describe('a line backing the account with no reason in it', () => {
  it('becomes the heading in the written form, so the list still names the account', () => {
    const written = 'Whitten Solutions is the right one to be looking at.\n\n- They bought $787 in Electronics and could buy $356,275.';
    expect(withoutBareBacking(written, 'Whitten Solutions', true)).toBe(
      '## Whitten Solutions\n\n- They bought $787 in Electronics and could buy $356,275.',
    );
  });

  it('is dropped from the spoken form, keeping the name, and kept where it carries a figure', () => {
    expect(withoutBareBacking('Whitten Solutions is the one to focus on. Electronics could be $356,275.', 'Whitten Solutions', false)).toBe(
      'Whitten Solutions. Electronics could be $356,275.',
    );
    const reasoned = 'Whitten Solutions is the one to focus on, with $356,275 open in Electronics.';
    expect(withoutBareBacking(reasoned, 'Whitten Solutions', false)).toBe(reasoned);
  });
});
