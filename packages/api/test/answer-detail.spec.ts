import { describe, it, expect } from 'vitest';
import { asksForDetail, asksForMore } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the answer does not volunteer the reading or the source, so asking for them has to still get them

describe('the rep can ask for what the answer does not volunteer', () => {
  it('gives back the reading, the questions and the source', async () => {
    const p = pipeline();
    const first = await p.run('detail', scopeFromToken('dana'), 'How many orders has Williams Collective placed?', 'c1');
    expect(first.answer?.written).not.toContain('Confidence and source');

    const second = await p.run('detail', scopeFromToken('dana'), 'why does that matter', 'c2');
    expect(second.outcome).toBe('answered');
    expect(second.answer?.written).toContain('Why it matters');
    expect(second.answer?.written).toContain('What to do');
    expect(second.answer?.written).toContain('Confidence and source');
  });

  it('costs no tool and no model call, since nothing new is being served', async () => {
    const p = pipeline();
    await p.run('detail-cost', scopeFromToken('dana'), 'How many orders has Williams Collective placed?', 'c1');
    const second = await p.run('detail-cost', scopeFromToken('dana'), 'where did that come from', 'c2');
    expect(second.tool).toBeNull();
    expect(second.llmCalls).toHaveLength(0);
    // no figure is introduced, so there is nothing here for the validator to trace
    expect(second.answer?.factualClaims).toHaveLength(0);
  });

  it('does not read the source line aloud, since a rep who is driving cannot use one', async () => {
    const p = pipeline();
    await p.run('detail-spoken', scopeFromToken('dana'), 'How many orders has Williams Collective placed?', 'c1');
    const second = await p.run('detail-spoken', scopeFromToken('dana'), 'why', 'c2');
    expect(second.answer?.spoken).not.toContain('Confidence and source');
    expect(second.answer?.spoken).not.toContain('**');
  });

  it('is an ordinary question when nothing has been answered yet', async () => {
    const p = pipeline();
    const r = await p.run('detail-cold', scopeFromToken('dana'), 'why does that matter', 'c1');
    expect(r.answer?.written ?? '').not.toContain('Why it matters');
  });
});

describe('asking for detail and asking for the rest stay apart', () => {
  const detail = ['why', 'why does that matter', 'what should I do', 'where did that come from', "what's the source", 'how do you know'];
  const more = ['more', 'tell me more', 'the rest', 'what else', 'next', 'keep going'];

  for (const t of detail) {
    it(`reads "${t}" as a request for the reading`, () => {
      expect(asksForDetail(t)).toBe(true);
      expect(asksForMore(t)).toBe(false);
    });
  }

  for (const t of more) {
    it(`leaves "${t}" to the held-back figures`, () => {
      expect(asksForMore(t)).toBe(true);
      expect(asksForDetail(t)).toBe(false);
    });
  }

  it('does not swallow a real question that merely starts with why', () => {
    expect(asksForDetail('why is Williams Collective down this year')).toBe(false);
    expect(asksForDetail('what should I do about the margin on Lighting')).toBe(false);
  });
});
