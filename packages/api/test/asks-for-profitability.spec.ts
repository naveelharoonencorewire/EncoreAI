import { describe, expect, it } from 'vitest';
import { asksForProfitability } from '@nudge/shared';

// net profit and cost to serve are held nowhere, and a pricing question that asks for neither must not be told so

describe('a question about profitability', () => {
  it('is read from the words', () => {
    expect(asksForProfitability("What's the Net Profit for I-AUTOMATION?")).toBe(true);
    expect(asksForProfitability("what's their bottom line")).toBe(true);
    expect(asksForProfitability('show me their profitability')).toBe(true);
    expect(asksForProfitability("what's their cost to serve")).toBe(true);
    expect(asksForProfitability('what does it cost to process their orders')).toBe(true);
    // "us" between cost and serve must not stop it reading as cost to serve
    expect(asksForProfitability('What does it cost us to serve them?')).toBe(true);
  });

  // a pricing and margin question must not be answered with "I don't have their net profit"
  it('is not read into a pricing or margin question', () => {
    expect(
      asksForProfitability(
        'Please try the DYNALECTRIC pricing and margin analysis again. Show the strongest opportunities and the evidence for each.',
      ),
    ).toBe(false);
    expect(asksForProfitability('what is their gross margin')).toBe(false);
    expect(asksForProfitability('how profitable is lighting for a contractor')).toBe(false);
  });
});
