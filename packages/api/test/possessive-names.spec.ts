import { describe, it, expect } from 'vitest';
import type { AccountMetrics, IntentName } from '@nudge/shared';
import { possessive, suggestionsFor, waysIn } from '@nudge/shared';
import { bestAndWorstLine } from '../src/answer/best-months';

const ENDS_IN_S = 'Shelton Enterprises';
const INTENTS: IntentName[] = ['customer_briefing', 'revenue_facts', 'item_facts', 'group_performance', 'recommendation', 'product_groups'];

describe('a name ending in s takes the apostrophe alone', () => {
  it("writes Enterprises' and keeps the s for any other name", () => {
    expect(possessive(ENDS_IN_S)).toBe("Shelton Enterprises'");
    expect(possessive('SUPERIOR METAL PRODUCTS')).toBe("SUPERIOR METAL PRODUCTS'");
    expect(possessive('Williams Collective')).toBe("Williams Collective's");
    expect(possessive("MCDONALD'S")).toBe("MCDONALD'S");
  });

  it("never offers a way in that reads Enterprises's", () => {
    const offered = INTENTS.flatMap((i) => waysIn(i, ENDS_IN_S, true, false)?.options ?? []);
    expect(offered.some((q) => q.includes("Shelton Enterprises'"))).toBe(true);
    expect(offered.filter((q) => q.includes("Enterprises's"))).toEqual([]);
  });

  it("never suggests a question that reads Enterprises's", () => {
    const asked = ['What has Shelton Enterprises stopped buying?', 'Brief me on Shelton Enterprises before my meeting'];
    const questions = suggestionsFor(asked, [ENDS_IN_S], null).questions;
    expect(questions).toContain("How are Shelton Enterprises' sales trending?");
  });

  it("says the highest month without Enterprises's", () => {
    const month = (n: number, value: number) => ({ key: `month_sales_${n}`, label: `Sales in Month ${n}`, value, display: `$${value}` });
    const series = { customer: { name: ENDS_IN_S }, facts: [month(1, 10), month(2, 30)] } as unknown as AccountMetrics;
    expect(bestAndWorstLine(series)).toBe("Shelton Enterprises' highest month was Month 2 at $30, and the lowest was Month 1 at $10.");
  });
});
