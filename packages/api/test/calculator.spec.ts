import { describe, it, expect } from 'vitest';
import { calculationFor, calculationWritten } from '@nudge/shared';

// sales arithmetic on numbers the rep supplies is worked out, not refused as unsupported

describe("arithmetic on the rep's own numbers", () => {
  it('works a dollar and percent change with the formula', () => {
    const c = calculationFor(
      "A distributor's sales increased from $120,000 to $150,000. Calculate the dollar change and percent change, and show the formula.",
    );
    expect(c?.lines).toEqual(['Dollar change: $150,000 - $120,000 = $30,000', 'Percent change: $30,000 / $120,000 x 100 = 25%']);
    expect(c?.formula).toBe('Percent change = (new - old) / old x 100');
  });

  it('works a weighted margin, which is 24% and not the average of the two rates', () => {
    const c = calculationFor(
      'Two orders have sales and gross margin as follows: Order A is $80,000 at 20% margin and Order B is $20,000 at 40% margin. Calculate the combined weighted gross margin and show the calculation.',
    );
    expect(c?.lines.at(-1)).toBe('Total gross profit $24,000 on total sales $100,000: $24,000 / $100,000 x 100 = 24%');
  });

  it('works a reorder point, 18 a day for 12 days plus 45 is 261', () => {
    const c = calculationFor(
      'Average daily demand is 18 units, supplier lead time is 12 days, and safety stock is 45 units. Calculate the reorder point, show the formula, and explain what triggers the reorder.',
    );
    expect(c?.lines).toEqual([
      'Demand over the lead time: 18 units a day x 12 days = 216 units',
      'Reorder point: 216 + 45 units of safety stock = 261 units',
      'A new order goes in when stock on hand falls to 261 units',
    ]);
    expect(c?.spoken).toContain('falls to 261');
  });

  it('works a gross margin from sales and gross profit', () => {
    const c = calculationFor(
      'A distributor sold $250,000 of material with $62,500 gross profit. Calculate gross margin percent, show the formula, and explain the result in one sentence.',
    );
    expect(c?.lines).toEqual([
      'Gross margin: $62,500 / $250,000 x 100 = 25%',
      'So 25% of every dollar sold is gross profit before operating costs',
    ]);
  });

  it('writes every figure it states into what may be quoted', () => {
    const c = calculationFor('Sales increased from $120,000 to $150,000. Calculate the percent change.');
    expect(c?.figures).toEqual(expect.arrayContaining(['$30,000', '25%', '$120,000']));
    expect(calculationWritten(c!)).toContain('Formula: Percent change');
  });

  it('leaves questions about their own figures alone', () => {
    expect(calculationFor('calculate how much Williams Collective sales increased from 2024 to 2025')).toBeNull();
    expect(calculationFor('what were their sales last year')).toBeNull();
    expect(calculationFor('their sales increased from $1,000 to $2,000')).toBeNull();
  });
});

// out loud the recogniser writes the amounts in words, and a sum that falls through leaves the model to work it out itself
describe('the same sums as they come out of the recogniser', () => {
  it('works a change written in dollars rather than with the sign', () => {
    const c = calculationFor(
      "A distributor's sales increased from 120,000 dollars to 150,000 dollars. What's the dollar change and the percent change?",
    );
    expect(c?.lines).toEqual(['Dollar change: $150,000 - $120,000 = $30,000', 'Percent change: $30,000 / $120,000 x 100 = 25%']);
  });

  it('works a weighted margin said in dollars and percent', () => {
    const c = calculationFor(
      'One order is 40,000 dollars at 20 percent and another is 60,000 dollars at 26.67 percent. What is the combined margin?',
    );
    expect(c).not.toBeNull();
    expect(c?.lines.join(' ')).toContain('$100,000');
  });
});
