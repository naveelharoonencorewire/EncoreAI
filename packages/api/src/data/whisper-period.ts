const TWO_YEARS = ' over the last two years';

const FIXES: Record<number, (text: string) => string> = {
  // a share of 731 days of purchases
  206: (t) =>
    t
      .replace(/(represents [\d.]+% of their total purchases)(?! over)/i, `$1${TWO_YEARS}`)
      .replace(/([\d.]+% of this account's purchases)(?! over)( are in)/i, `$1${TWO_YEARS}$2`),
  // the stock share's shortfall from 80% times the drop sales, never the gap to the 50% it names, and the share it calls high is under 50% on every row
  208: (t) => t.replace(/\s*This high share suggests we could be missing on perhaps \$[\d,.]+ worth of sales opportunities\./i, ''),
  // "additional revenues" is eight times the best quarter over the quarters bought, which matches what the sentence claims on almost no rows
  211: (t) => t.replace(/, if we could achieve this every quarter it would result in \$[\d,.]+ of additional revenues\./i, '.'),
  212: (t) => t.replace(/, if we could achieve this every quarter it would result in \$[\d,.]+ of additional revenues\./i, '.'),
  // "each year" on 731 days of sales, beside a peer average that is two years too
  213: (t) =>
    t
      .replace(/(buys only \$[\d,.]+) each year/i, `$1${TWO_YEARS}`)
      .replace(/(with an average spend of \$[\d,]+(?:\.\d\d)?)(?![\d,]|\.\d)(?! over)/i, `$1${TWO_YEARS}`),
  // the total for every single line order, stated as the cost of one; 301 and 307 say the same words over a real unit cost
  303: (t) => t.replace(/\s*Each order costs \$[\d,.]+ to fulfill\./i, ''),
  304: (t) => t.replace(/(sold at a negative margin)(?! over)/i, `$1${TWO_YEARS}`),
  // the low profit orders of 731 days, and the cost "incurred" is the $25 trigger times the count, an assumption stated as spent
  306: (t) =>
    t
      .replace(/(placed [\d,]+ orders)(?! over)( which were sold)/i, `$1${TWO_YEARS}$2`)
      .replace(/\s*To handle these costs the company incurred \$[\d,.]+\./i, ''),
  // large job sales less 40% of what they already buy, existing sales and not incremental ones
  308: (t) => t.replace(/\s*Our model suggests there could be as much as \$[\d,.]+ worth of incremental opportunity in stock sales\./i, ''),
  // orders times the whole goal, never the gap to it
  311: (t) => t.replace(/\s*If we upsold to this level we would add \$[\d,.]+ in new revenues each year\./i, ''),
  402: (t) => t.replace(/(Prior to that their average margin rate)(?! over) (was -?[\d,.]+%)/i, '$1 over the previous three quarters $2'),
  // the "non over ride" margin is the overall one with the overrides in it, and the lost profitability is built from it
  404: (t) =>
    t
      .replace(/\s*Their non over ride average margin is -?[\d,.]+%\./i, '')
      .replace(/\s*This over ride discount amounted to \$[\d,.]+ of lost profitability\./i, ''),
  406: (t) => t.replace(/(on purchases of \$[\d,.]+)(?! over)\./i, '$1 over the previous three quarters.'),
  // a share of sales called a share of orders, which differs by a point or more on most rows
  407: (t) => t.replace(/has had [\d.]+% of their orders sold at overridden pricing/i, 'has had orders sold at overridden pricing'),
  // the margin and the sales are the slow items' alone, never the account's where the two differ
  413: (t) => t.replace(/\s*Currently their gross margin is -?[\d,.]+% on sales of \$[\d,.]+\./i, ''),
  // every item bought over two years, not the stock order items
  702: (t) =>
    t
      .replace(/(purchased [\d,]+ different items) in stock orders/i, `$1${TWO_YEARS}`)
      .replace(/(largest product category is .+?, which were \d+% of their total purchases)(?! over)/i, `$1${TWO_YEARS}`),
  // ChannelRev201's two year gap, beside a line that is all twelve months
  703: (t) => t.replace(/(less than we would anticipate)(?! over)/i, `$1${TWO_YEARS}`),
  // the type's average is its mean item count over two years, where one year is far off
  705: (t) => t.replace(/(typically buy [\d,]+ items)(?! over)/i, `$1${TWO_YEARS}`),
  706: (t) => t.replace(/(single item or low dollar orders)(?! in the last year)/i, '$1 in the last year'),
};

// the briefing's "largest opportunity" is the biggest of the month's openings and their sentence calls every one a sale drop
export const LARGEST_THIS_MONTH = 708;
export const MONTHLY_MARGIN_DROP = 105;
export const MONTHLY_GROUP_DROP = 109;

const SALE_DROP = /recovering a sale drop of (\$\d[\d,]*(?:\.\d+)?) this month(?! in)\.?/i;
const MARGIN_LOSS = /margin decreased from (-?[\d.]+%) to (-?[\d.]+%).*?profit loss of (\$\d[\d,]*(?:\.\d+)?)/i;

const CENTS = /\$(\d{1,3}(?:,\d{3})+|\d{3,})\.(\d\d)\b/g;

export function wholeDollars(text: string): string {
  return text.replace(CENTS, (_, whole: string, cents: string) => {
    const dollars = Number(whole.replace(/,/g, '')) + (Number(cents) >= 50 ? 1 : 0);
    return `$${dollars.toLocaleString('en-US')}`;
  });
}

export function largestThisMonth(text: string, month: readonly { channelId: number; text: string }[]): string {
  const m = SALE_DROP.exec(text);
  if (!m) return text;
  const figure = m[1];
  const margin = month
    .filter((w) => w.channelId === MONTHLY_MARGIN_DROP)
    .map((w) => MARGIN_LOSS.exec(w.text))
    .find((x) => x && wholeDollars(x[3]) === wholeDollars(figure));
  // a replacer function, since "$1,000" written back as a replacement string reads as a reference to the first group
  if (margin)
    return text.replace(
      SALE_DROP,
      () => `recovering ${figure} of profit lost this month, when their average margin fell from ${margin[1]} to ${margin[2]}.`,
    );
  if (month.some((w) => w.channelId === MONTHLY_GROUP_DROP))
    return text.replace(
      SALE_DROP,
      () => `winning back ${figure} of sales this month in the product groups that fell below their usual month.`,
    );
  return text.replace(SALE_DROP, () => `worth ${figure} this month.`);
}

// 503's "orders" are 502's product count on every account and 505 divides sales by it, so neither is served; 502 says it in its own words
const NOT_SERVED = new Set([503, 505]);

export function isServed(channelId: number): boolean {
  return !NOT_SERVED.has(channelId);
}

export function servedText(channelId: number, text: string): string {
  const fix = FIXES[channelId];
  return noneNotZero(wholeDollars(fix ? fix(text) : text));
}

export function noneNotZero(text: string): string {
  return (
    text
      .replace(/\b0 were purchased frequently, accounting for 0% of (their|its) total purchases/gi, 'none were purchased frequently')
      .replace(/\b1 were purchased frequently\b/g, '1 was purchased frequently')
      .replace(
        /\bThe remaining 1 items were purchased less than once a quarter, and make up\b/g,
        'The remaining 1 item was purchased less than once a quarter, and makes up',
      )
      // with none frequent there is nothing for "the remaining" to be the rest of, and the 100% is every item
      .replace(
        /none were purchased frequently\.\s*The remaining ([\d,]+) items were purchased less than once a quarter, and make up 100% of (?:their|its) total purchases\./gi,
        'none were purchased frequently: all $1 were purchased less than once a quarter.',
      )
      .replace(/\bactive accounts for (\d+) of the last (\d+) quarters\b/gi, 'active in $1 of the last $2 quarters')
  );
}

// 201's short form sets two years of sales beside half the two year model and calls it the extra a year, 305's calls the cost of the orders what they purchased
const LONG_FORM_ONLY = new Set([201, 305]);

export function servedShortText(channelId: number, shortText: string | null): string | null {
  if (!shortText || LONG_FORM_ONLY.has(channelId)) return null;
  return servedText(channelId, shortText.trim());
}
