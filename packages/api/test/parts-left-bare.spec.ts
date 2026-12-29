import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { OTHER_PARTS_ON_SCREEN } from '../src/answer/answer-layout';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';

// a part whose every row the first answer already printed is only its heading, which on screen reads as a list that never came

const answers = new AnswerGenerationService(new FakeLlmProvider());

function answer(written: string, spoken: string): GeneratedAnswer {
  return { written, spoken, factualClaims: written.split('\n').filter((l) => l.startsWith('- ')), suggestedTalkingPoints: [] };
}

const MIX = answer(
  '## the customer types across your accounts\n- OEM-Industrial Machinery - Sales $33,253,597\n- OEM-Air Handling - Sales $26,511,044',
  'OEM-Industrial Machinery is your largest customer type by sales.',
);
const SAME_ROW = answer('## your OEM-Air Handling accounts\n- OEM-Air Handling - Sales $26,511,044', 'OEM-Air Handling is $26,511,044.');
const NEW_ROW = answer('## Williams Collective - top items by sales\n- Plumbing Supplies (4325394) - Sales $30,641', 'Plumbing Supplies.');

describe('a part left with only its heading is dropped', () => {
  it('on voice puts nothing on screen and never says the rest is there', () => {
    const r = answers.withParts(MIX, [SAME_ROW], true);
    expect(r.onScreen ?? '').toBe('');
    expect(r.answer.spoken).not.toContain(OTHER_PARTS_ON_SCREEN);
    expect(r.answer.spoken).toBe(MIX.spoken);
  });

  it('typed leaves the heading out of the written answer', () => {
    const r = answers.withParts(MIX, [SAME_ROW], false);
    expect(r.answer.written).not.toContain('your OEM-Air Handling accounts');
    expect(r.answer.spoken).not.toContain(OTHER_PARTS_ON_SCREEN);
  });

  it('keeps a part with a new row, and drops only the bare one beside it', () => {
    const r = answers.withParts(MIX, [SAME_ROW, NEW_ROW], true);
    expect(r.onScreen).toContain('Plumbing Supplies (4325394)');
    expect(r.onScreen).not.toContain('your OEM-Air Handling accounts');
    expect(r.answer.spoken).toContain(OTHER_PARTS_ON_SCREEN);
  });
});
