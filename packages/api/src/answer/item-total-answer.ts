import type { GeneratedAnswer, MetricFact } from '@nudge/shared';
import type { ItemTotal } from '../tools/tool-requests';
import { namedItemsSaid, shownItem, spokenItems } from './speakable';

function said(total: ItemTotal, key: string, one: string, many: string): string | null {
  const f = total.facts.find((x) => x.key === key);
  return f ? `${f.display} ${f.value === 1 ? one : many}` : null;
}

const listed = (facts: readonly MetricFact[]): string => facts.map((f) => `${f.label} ${f.display}`).join(', ');

// each code with its own sales and units, said out loud, for "what were the others" or "what were their prices" after a total
function eachCodeSaid(total: ItemTotal): string {
  const lines = total.items.map((it) => {
    const sales = it.facts.find((f) => f.key === 'item_sales')?.display;
    const units = it.facts.find((f) => f.key === 'item_units')?.display;
    return `${it.code ?? it.label} ${[sales, units ? `${units} units` : null].filter(Boolean).join(' and ') || 'no sales'}`;
  });
  const when = total.period ? `over ${total.period}` : 'in the last 12 months';
  const more = total.partial ? ' There are more item codes than these.' : '';
  return `${total.customer.name}, ${total.covers} ${when}, code by code: ${lines.join('; ')}.${more}`;
}

// the wording is fixed and every figure in it is one the read served, so nothing here is the model's
export function itemTotalAnswer(total: ItemTotal, each = false): GeneratedAnswer {
  const name = total.customer.name;
  const sales = total.facts.find((f) => f.key === 'item_total_sales');
  const units = said(total, 'item_total_units', 'unit', 'units');
  const orders = said(total, 'item_total_orders', 'order', 'orders');
  const codes = said(total, 'item_total_codes', 'item code', 'item codes');
  const top = total.items[0];

  const written = [
    `## ${name} - ${total.covers}`,
    ...total.facts.map((f) => `- ${f.label}: ${f.display}`),
    ...(top ? ['', 'The largest of them:', ...total.items.map((it) => `- ${it.label} - ${listed(it.facts)}`)] : []),
    ...(total.partial ? ['', 'There are more item codes than the ones listed here.'] : []),
  ].join('\n');

  const bought = `${name} bought ${sales ? `${sales.display} of ` : ''}${total.covers} ${total.period ? `over ${total.period}` : 'in the last 12 months'}`;
  const counts = codes ? [units, `across ${codes}`] : [units, orders ? `on ${orders}` : null];
  const tail = counts.filter((c): c is string => c !== null).join(' ');
  // said by its code alone: GPT Live reads a label's brackets and slashes aloud ("wire slash copper, open paren")
  const largest = top ? ` The largest is ${top.code ?? top.label} at ${top.facts[0]?.display ?? 'no sales'}.` : '';
  const spoken = each && total.items.length > 0 ? eachCodeSaid(total) : `${bought}${tail ? `, ${tail}` : ''}.${largest}`;

  return {
    spoken,
    written,
    factualClaims: [
      ...total.facts.map((f) => `${total.covers} ${f.label}: ${f.display}`),
      ...total.items.flatMap((it) => it.facts.map((f) => `${it.label} ${f.label}: ${f.display}`)),
    ],
    suggestedTalkingPoints: [],
    // voice says an item by its group and never reads the code out
    spokenItems: top
      ? spokenItems(total.items.map((it) => shownItem(it.label, it.code)))
      : namedItemsSaid([{ label: total.covers, group: total.group }]),
  };
}
