import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { analysisNotWorkedOut, asksBookReturns } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// whole-book analysis no tool works out was answered with a nearby list that looked like the answer, "resumed purchasing" as returns among them

const NOT_WORKED_OUT = [
  "Which 20 customers generated the highest sales? Show each customer's sales amount, share of entity sales, prior-period sales, and percentage change.",
  'For Williams Collective, which product groups generated the highest sales? Show sales, percentage of account sales, and change from the previous period.',
  'Which customers contributed the most to the increase in total sales? Show current sales, prior-period sales, dollar growth, and contribution to entity growth.',
  'Which customers contributed the most to the decrease in total sales? Show the sales reduction, percentage decline, and product groups contributing to that decline.',
  'For Williams Collective, how much sales came from each product group each month? Highlight groups gaining or losing share of account sales.',
  'Which customers purchased from us for the first time during the period? Show first purchase date, sales since that date, order count, and product groups purchased.',
  'Which customers resumed purchasing after at least six completed months without purchases? Show the purchase gap, return date, and sales since returning.',
  'How concentrated are sales among the top 5, 10, and 20 customers? Show their combined sales and percentage of entity sales.',
  'For Williams Collective, what were the highest and lowest sales months? Show sales amounts and the products contributing most to each month.',
  'Which product groups increased sales while total entity sales declined? Show current sales, prior-period sales, growth rate, and purchasing customer count.',
  'Which customers increased sales in at least three consecutive completed months? Show the monthly sales sequence and total increase.',
  'Which customers had sales above $100,000 but declined by more than 20%? Show current sales, prior-period sales, and dollar decline.',
  'What proportion of sales came from customers purchasing in both comparison periods versus customers purchasing in only one period? Show the sales contribution of each group.',
  'Which product groups gained the most purchasing customers? Show customer counts, sales amounts, and changes from the previous period.',
  "How much did the highest-selling month contribute to annual sales? Show that month's customer and product-group breakdown alongside the annual total.",
  'Which accounts should receive a sales performance review based on the largest absolute sales changes? Show the top increases and decreases with supporting amounts.',
];

const WORKED_OUT = [
  'Which products generated the highest sales across all customers? Show sales amount, quantity sold, purchasing customer count, and prior-period comparison.',
  'For Williams Collective, what proportion of sales came from its five highest-selling products? Show those products and the remaining sales amount.',
  'Which customers had higher purchased quantities but lower sales for products bought in both periods? Show quantity, sales, and average selling price changes.',
  'what percentage of their sales is on agreement price',
  'what share of total sales is on contract pricing',
  'how concentrated are their sales',
  'which of my accounts returned the most',
  'which accounts are growing the most',
  'what are their best-selling items',
  'who are my largest accounts by sales',
];

describe('analysis the tools do not work out', () => {
  it('is told from what they do', () => {
    for (const q of NOT_WORKED_OUT) expect(analysisNotWorkedOut(q), q).not.toBeNull();
    for (const q of WORKED_OUT) expect(analysisNotWorkedOut(q), q).toBeNull();
  });

  it('never reads an account coming back to buy as returns', () => {
    expect(asksBookReturns(NOT_WORKED_OUT[6])).toBe(false);
    expect(asksBookReturns('which customers started buying again, and since returning how much have they spent')).toBe(false);
    expect(asksBookReturns('which of my accounts returned the most')).toBe(true);
    expect(asksBookReturns('which customers have the largest returns')).toBe(true);
  });

  it('names what it cannot work out in words that read', () => {
    expect(analysisNotWorkedOut(NOT_WORKED_OUT[4])?.what).toBe("how each product group's share of an account's sales moves");
  });

  it('says so plainly, with no tool and no list beside it', async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), NOT_WORKED_OUT[6], randomUUID());
    expect(r.outcome).toBe('unsupported');
    expect(r.tool).toBeNull();
    expect(r.answer?.written).toBe("I can't work out which accounts came back after months without buying from your figures yet.");
  });

  it('offers the nearest view, and a yes shows it', async () => {
    const p = pipeline();
    const session = randomUUID();
    const scope = scopeFromToken('dana');
    const first = await p.run(session, scope, NOT_WORKED_OUT[10], randomUUID());
    expect(first.answer?.written).toBe(
      "I can't work out which accounts have grown month after month from your figures yet. Say the word and I'll show you the accounts growing the most year on year.",
    );
    const yes = await p.run(session, scope, 'yes please', randomUUID());
    expect(yes.intent).toBe('portfolio');
    expect(yes.tool).toBe('GetPortfolio');
    expect(yes.answer?.written).toContain('growing the most year on year');
  });
});
