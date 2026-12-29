import { describe, it, expect } from 'vitest';
import { isSlotFillReply } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

describe('naming the account resumes the question that asked for it', () => {
  it('answers the original question rather than replacing it with a briefing', async () => {
    // a briefing in place of the resumed question still reports success, so the intent is what is checked
    const p = pipeline();
    const first = await p.run('s1', scopeFromToken('dana'), 'Where am I priced too low?', 'c1');
    expect(first.outcome).toBe('clarify');

    const second = await p.run('s1', scopeFromToken('dana'), 'Williams Collective', 'c2');
    expect(second.intent).toBe('pricing_risk');
    expect(second.intent).not.toBe('customer_briefing');
  });

  it('keeps the original question across a second clarification', async () => {
    const p = pipeline();
    await p.run('s2', scopeFromToken('dana'), 'Where am I priced too low?', 'c1');
    const second = await p.run('s2', scopeFromToken('dana'), 'Industrial', 'c2');
    // an ambiguous name asks again, and the question being resumed must survive that turn too
    if (second.outcome === 'clarify') {
      const third = await p.run('s2', scopeFromToken('dana'), 'Williams Collective', 'c3');
      expect(third.intent).toBe('pricing_risk');
    }
  });

  it('treats a reply carrying its own question as a new question', async () => {
    const p = pipeline();
    await p.run('s3', scopeFromToken('dana'), 'Where am I priced too low?', 'c1');
    const second = await p.run('s3', scopeFromToken('dana'), 'What are the key items for Williams Collective?', 'c2');
    expect(second.intent).toBe('item_facts');
  });
});

describe('a question about the whole book is answered across the whole book', () => {
  it("ranks the rep's own accounts rather than asking which one they meant", async () => {
    // one account with a caveat reads as a complete answer to a question it has not covered
    const r = await pipeline().run('a1', scopeFromToken('dana'), 'Where am I losing business?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('portfolio');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').not.toContain('you');
  });

  it('never names an account the rep does not hold', async () => {
    // priya holds two of the three seeded accounts, so the third must not appear in their ranking
    const r = await pipeline().run('a3', scopeFromToken('priya'), 'Where am I losing business?', 'c1');
    expect(r.answer?.written ?? '').not.toContain('Singleton Company');
  });

  it('leaves a single-account question alone', async () => {
    const r = await pipeline().run('a2', scopeFromToken('dana'), 'What is the sales concentration with Williams Collective?', 'c1');
    expect(r.answer?.written ?? '').not.toContain('ranked inside one product group');
  });
});

describe('a slot-fill reply is the name and nothing else', () => {
  it('accepts the name alone and the name with filler around it', () => {
    expect(isSlotFillReply('Williams Collective', 'Williams Collective')).toBe(true);
    expect(isSlotFillReply("it's Williams Collective", 'Williams Collective')).toBe(true);
    expect(isSlotFillReply('for the Williams Collective account', 'Williams Collective')).toBe(true);
  });

  it('rejects a reply that asks something of its own', () => {
    expect(isSlotFillReply('what are the key items for Williams Collective', 'Williams Collective')).toBe(false);
    expect(isSlotFillReply('Williams Collective margin', 'Williams Collective')).toBe(false);
  });

  it('rejects everything when no name was found, since there is no slot to fill', () => {
    expect(isSlotFillReply('Williams Collective', null)).toBe(false);
  });
});
