// worked here so every figure is computed and none is a model's, with the formula shown

export interface Calculation {
  title: string;
  lines: string[];
  formula: string;
  spoken: string;
  figures: string[];
}

const ASKS_TO_CALCULATE =
  /\b(?:calculat\w*|comput\w*|work\s+out|figure\s+out|show\s+(?:me\s+)?(?:the\s+)?(?:formula|math|working|calculation))\b|\bwhat(?:'s|\s+is|\s+would\s+be|\s+are)\s+the\s+(?:dollar|percent\w*|gross|weighted|combined|blended|reorder)\b/i;

function num(s: string): number {
  return Number(s.replace(/,/g, ''));
}

function money(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function pct(v: number): string {
  const r = Math.round(v * 10) / 10;
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}%`;
}

function count(v: number): string {
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

// out loud the recogniser writes "120,000 dollars" where a typed question has "$120,000", and missing either sends the sum to a model to work out itself
const AMOUNT = String.raw`\$?\s?(\d[\d,]*(?:\.\d+)?)(?:\s*(?:dollars?|usd|bucks))?`;

const CHANGE = new RegExp(
  String.raw`\b(?:increas\w*|decreas\w*|grew|rose|fell|dropped|went|changed|moved)\s+from\s+${AMOUNT}\s+to\s+${AMOUNT}`,
  'i',
);
const MARGIN = new RegExp(
  String.raw`\b(?:sold|sales\s+of|revenue\s+of)\s+${AMOUNT}[^.?]*?\bwith\s+${AMOUNT}\s+(?:of\s+)?gross\s+profit`,
  'i',
);
const AT_RATE = /(?:\$\s?(\d[\d,]*(?:\.\d+)?)|(\d[\d,]*(?:\.\d+)?)\s*dollars?)\s+at\s+(\d+(?:\.\d+)?)\s*(?:%|percent)/gi;
const DEMAND = /\bdaily\s+demand\D{0,20}?(\d[\d,]*(?:\.\d+)?)/i;
const LEAD = /\blead\s+time\D{0,20}?(\d[\d,]*(?:\.\d+)?)/i;
const SAFETY = /\bsafety\s+stock\D{0,20}?(\d[\d,]*(?:\.\d+)?)/i;

function change(text: string): Calculation | null {
  const m = CHANGE.exec(text);
  if (!m) return null;
  const from = num(m[1]);
  const to = num(m[2]);
  // "increased from 2024 to 2025" is two years about their own figures, never two numbers to subtract
  const isYear = (v: number, said: string): boolean => /^\d{4}$/.test(said.trim()) && v >= 1990 && v <= 2100;
  const dollars = /\$|\bdollars?\b|\busd\b|\bbucks\b/i.test(m[0]);
  if (from === 0 || (!dollars && isYear(from, m[1]) && isYear(to, m[2]))) return null;
  const diff = to - from;
  const p = (diff / from) * 100;
  const show = dollars ? money : count;
  const lines = [
    `Dollar change: ${show(to)} - ${show(from)} = ${show(diff)}`,
    `Percent change: ${show(diff)} / ${show(from)} x 100 = ${pct(p)}`,
  ];
  if (!dollars) lines[0] = `Change: ${show(to)} - ${show(from)} = ${show(diff)}`;
  return {
    title: 'Dollar and percent change',
    lines,
    formula: 'Percent change = (new - old) / old x 100',
    spoken: `That's ${diff < 0 ? 'a fall' : 'a rise'} of ${show(Math.abs(diff))}, or ${pct(Math.abs(p))}: the change divided by the starting ${show(from)}.`,
    figures: [show(to), show(from), show(diff), show(Math.abs(diff)), pct(p), pct(Math.abs(p))],
  };
}

function grossMargin(text: string): Calculation | null {
  const m = MARGIN.exec(text);
  if (!m) return null;
  const sales = num(m[1]);
  const profit = num(m[2]);
  if (sales === 0) return null;
  const rate = (profit / sales) * 100;
  return {
    title: 'Gross margin',
    lines: [
      `Gross margin: ${money(profit)} / ${money(sales)} x 100 = ${pct(rate)}`,
      `So ${pct(rate)} of every dollar sold is gross profit before operating costs`,
    ],
    formula: 'Gross margin % = gross profit / sales x 100',
    spoken: `Gross margin is ${pct(rate)}: ${money(profit)} of gross profit on ${money(sales)} of sales, so ${pct(rate)} of every dollar sold is gross profit before operating costs.`,
    figures: [money(profit), money(sales), pct(rate)],
  };
}

function weightedMargin(text: string): Calculation | null {
  if (!/\b(?:weighted|combined|blended|overall|total)\b/i.test(text) || !/\bmargin\b/i.test(text)) return null;
  const orders = [...text.matchAll(AT_RATE)].map((m) => ({ sales: num(m[1] ?? m[2]), rate: num(m[3]) }));
  if (orders.length < 2) return null;
  const sales = orders.reduce((s, o) => s + o.sales, 0);
  if (sales === 0) return null;
  const profit = orders.reduce((s, o) => s + (o.sales * o.rate) / 100, 0);
  const rate = (profit / sales) * 100;
  return {
    title: 'Weighted gross margin',
    lines: [
      ...orders.map(
        (o) =>
          `Gross profit at ${pct(o.rate)} on ${money(o.sales)}: ${money(o.sales)} x ${pct(o.rate)} = ${money((o.sales * o.rate) / 100)}`,
      ),
      `Total gross profit ${money(profit)} on total sales ${money(sales)}: ${money(profit)} / ${money(sales)} x 100 = ${pct(rate)}`,
    ],
    formula: 'Weighted margin % = total gross profit / total sales x 100, so each order counts by its size',
    spoken: `The combined margin is ${pct(rate)}: ${money(profit)} of gross profit on ${money(sales)} of sales. It sits nearer the larger order's rate because each order counts by its size.`,
    figures: [
      ...orders.flatMap((o) => [money(o.sales), pct(o.rate), money((o.sales * o.rate) / 100)]),
      money(profit),
      money(sales),
      pct(rate),
    ],
  };
}

function reorderPoint(text: string): Calculation | null {
  if (!/\breorder\b/i.test(text)) return null;
  const d = DEMAND.exec(text);
  const l = LEAD.exec(text);
  if (!d || !l) return null;
  const demand = num(d[1]);
  const lead = num(l[1]);
  const s = SAFETY.exec(text);
  const safety = s ? num(s[1]) : 0;
  const during = demand * lead;
  const point = during + safety;
  return {
    title: 'Reorder point',
    lines: [
      `Demand over the lead time: ${count(demand)} units a day x ${count(lead)} days = ${count(during)} units`,
      `Reorder point: ${count(during)} + ${count(safety)} units of safety stock = ${count(point)} units`,
      `A new order goes in when stock on hand falls to ${count(point)} units`,
    ],
    formula: 'Reorder point = daily demand x lead time in days + safety stock',
    spoken: `The reorder point is ${count(point)} units: ${count(during)} units of demand over the ${count(lead)} day lead time, plus ${count(safety)} of safety stock. A new order goes in when stock on hand falls to ${count(point)}.`,
    figures: [count(demand), count(lead), count(during), count(safety), count(point)],
  };
}

export function calculationFor(text: string): Calculation | null {
  const t = String(text ?? '');
  if (!ASKS_TO_CALCULATE.test(t)) return null;
  return weightedMargin(t) ?? grossMargin(t) ?? reorderPoint(t) ?? change(t);
}

export function calculationWritten(c: Calculation): string {
  return [`## ${c.title}`, ...c.lines.map((l) => `- ${l}`), '', `Formula: ${c.formula}`].join('\n');
}
