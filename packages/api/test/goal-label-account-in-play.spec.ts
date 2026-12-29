import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a goal button's words after a briefing ask about that account, so they get its whispers of that kind and never the briefing again

describe('a goal label with an account in play reads that kind of whisper for it', () => {
  it.each([
    ['Look for new issues', 'monthly', 'GetPeriodSales'],
    ['Reverse trends', 'trending', 'GetWhispersByCategory'],
    ['Recover price', 'pricing', 'GetWhispersByCategory'],
    ['Increase revenue', 'revenue', 'GetWhispersByCategory'],
    ['Improve operational costs', 'operations', 'GetWhispersByCategory'],
  ])('answers %s after a briefing with the account in play as %s', async (label, intent, tool) => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const session = randomUUID();
    const first = await p.run(session, s, 'What should I talk to Williams Collective about?', randomUUID());
    expect(first.intent).toBe('customer_briefing');
    const r = await p.run(session, s, label, randomUUID());
    expect(r.intent).toBe(intent);
    expect(r.tool).toBe(tool);
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });
});

describe('new issues for the account in play are what its monthly feed flagged', () => {
  it('lists the flags, which a briefing repeated in its place never showed', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const session = randomUUID();
    await p.run(session, s, 'What should I talk to Williams Collective about?', randomUUID());
    const r = await p.run(session, s, 'Look for new issues', randomUUID());
    expect(r.answer?.written).toContain('What the monthly feed flagged');
  });
});
