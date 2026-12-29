import { possessive } from '@nudge/shared';
import type { AccountMetrics, GeneratedAnswer } from '@nudge/shared';

const MONTH_FACT = /^month_sales_\d+$/;
const ASKS_PRODUCTS = /\b(?:products?|items?|skus?|product\s+groups?)\b/i;

export const PRODUCTS_BEHIND_MONTHS = "I can't yet break a month down by product, so the products behind each month aren't shown.";

// the highest and lowest of the months served, read off the same figures the list under it shows
export function bestAndWorstLine(series: AccountMetrics): string | null {
  const months = series.facts.filter((f) => MONTH_FACT.test(f.key) && typeof f.value === 'number');
  if (months.length < 2) return null;
  const top = months.reduce((a, b) => ((b.value as number) > (a.value as number) ? b : a));
  const low = months.reduce((a, b) => ((b.value as number) < (a.value as number) ? b : a));
  const month = (label: string): string => label.replace(/^Sales in /, '');
  return `${possessive(series.customer.name)} highest month was ${month(top.label)} at ${top.display}, and the lowest was ${month(low.label)} at ${low.display}.`;
}

export function withBestAndWorst(answer: GeneratedAnswer, series: AccountMetrics, text: string): GeneratedAnswer {
  const best = bestAndWorstLine(series);
  if (!best) return answer;
  const behind = ASKS_PRODUCTS.test(text) ? PRODUCTS_BEHIND_MONTHS : null;
  return {
    ...answer,
    written: [best, answer.written, behind].filter(Boolean).join('\n\n'),
    spoken: [best, behind].filter(Boolean).join(' '),
    factualClaims: [...answer.factualClaims, best],
  };
}
