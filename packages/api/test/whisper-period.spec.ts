import { describe, expect, it } from 'vitest';
import { isServed, largestThisMonth, servedShortText, servedText } from '../src/data/whisper-period';

// each template was rebuilt from the ledger: a clause whose figure is not what it says is cut, and a two year figure with no period is given one

const T702 =
  "Their sales were 35% stock orders and 65% drop shipments. They've purchased 2279 different items in stock orders. Their largest product category is Channel Cable Tray Straight Sections, which were 19% of their total purchases.";

describe('their briefing rows', () => {
  it('says the two years the item count and the largest category cover, and changes no other word', () => {
    expect(servedText(702, T702)).toBe(
      "Their sales were 35% stock orders and 65% drop shipments. They've purchased 2279 different items over the last two years. Their largest product category is Channel Cable Tray Straight Sections, which were 19% of their total purchases over the last two years.",
    );
  });

  it('says the two years the largest opportunity covers', () => {
    const t =
      'Currently they buy 106 of the 144 product lines we offer that align with their customer type. Analysis suggests their largest opportunity is with WIRE where they are buying approximately $3,898,945.41 less than we would anticipate.';
    expect(servedText(703, t)).toBe(t.replace('$3,898,945.41', '$3,898,945').replace('anticipate.', 'anticipate over the last two years.'));
  });

  it('serves an amount of $100 or more in whole dollars and leaves smaller ones their cents', () => {
    expect(servedText(703, 'approximately $16,970.11 less')).toBe('approximately $16,970 less');
    expect(servedText(703, 'about $1,999.50 and $250.49')).toBe('about $2,000 and $250');
    expect(servedText(301, 'a unit cost of $12.75 and $0.62')).toBe('a unit cost of $12.75 and $0.62');
  });

  it('adds nothing twice', () => {
    const once = servedText(702, T702);
    expect(servedText(702, once)).toBe(once);
    expect(servedText(701, T702)).toBe(T702);
  });
});

describe('clauses whose figure is not what they say are cut', () => {
  it('drops the added revenue that is orders times the whole goal', () => {
    const t =
      'This customer has placed 2 orders in the last year, with an average invoice value of $49. In general our goal is for each invoice to be greater than $75. If we upsold to this level we would add $150 in new revenues each year.';
    expect(servedText(311, t)).toBe(
      'This customer has placed 2 orders in the last year, with an average invoice value of $49. In general our goal is for each invoice to be greater than $75.',
    );
  });

  it('drops a total stated as the cost of one order, and only on that channel', () => {
    const t =
      'They placed 2537 orders last year, which is 54% of their 4721 total orders. Their average order size was $74. Each order costs $45,258 to fulfill. Single line item orders can be an indicator of not being the primary source for a customer.';
    expect(servedText(303, t)).toBe(
      'They placed 2537 orders last year, which is 54% of their 4721 total orders. Their average order size was $74. Single line item orders can be an indicator of not being the primary source for a customer.',
    );
    const unit = 'This account has placed 213 orders over the past year. Each order costs approximately $17.84 to fulfill.';
    expect(servedText(301, unit)).toBe(unit);
  });

  it('drops the additional revenues that are not what the sentence claims', () => {
    const t =
      "This account has purchased LTNG in only 1 of the last 8 quarters. This could be a sign of products being purchased from other sources. This account's best quarterly purchases were $152,263, if we could achieve this every quarter it would result in $1,218,100 of additional revenues.";
    expect(servedText(211, t)).toBe(
      "This account has purchased LTNG in only 1 of the last 8 quarters. This could be a sign of products being purchased from other sources. This account's best quarterly purchases were $152,263.",
    );
    const whole =
      'This account has purchased in only 1 of the last 8 quarters. Their best quarterly purchases were $105,230, if we could achieve this every quarter it would result in $841,843 of additional revenues.';
    expect(servedText(212, whole)).toBe(
      'This account has purchased in only 1 of the last 8 quarters. Their best quarterly purchases were $105,230.',
    );
  });

  it('gives the concentration share its two years in both forms', () => {
    const t =
      'This account has the bulk of their purchases in one product group - LTNG. Their purchases of $192 represents 100% of their total purchases. Typically no single product should be more than 30%-40% of a customers purchases.';
    expect(servedText(206, t)).toContain('represents 100% of their total purchases over the last two years. Typically');
    expect(servedShortText(206, "100% of this account's purchases are in LTNG. They could be buying more product lines.")).toBe(
      "100% of this account's purchases over the last two years are in LTNG. They could be buying more product lines.",
    );
  });
});

describe('short forms that misname a figure are not served', () => {
  it('sends 201 and 305 to their long form and leaves the others alone', () => {
    expect(servedShortText(201, 'The customer is buying $3,879,563 of WIRE, but could buy $3,889,254 more per year.')).toBeNull();
    expect(
      servedShortText(
        305,
        'In the last year this account purchased $3,167 worth of product, sold at a lower than average margin of only 12%.',
      ),
    ).toBeNull();
    expect(servedShortText(203, ' Sales of ELECT were $109,953. ')).toBe('Sales of ELECT were $109,953.');
    expect(servedShortText(210, null)).toBeNull();
  });
});

// the remaining templates, each rebuilt from the ledger
describe('the rest of the templates', () => {
  const cases: [number, string, string][] = [
    [
      208,
      'This account has 12% of their product drop shipped, worth $218,583 in the last year. Typically customers have a mix of stock sales and drop shipments. We would expect their drop ship share to average around 50%. This high share suggests we could be missing on perhaps $147,958 worth of sales opportunities.',
      'This account has 12% of their product drop shipped, worth $218,583 in the last year. Typically customers have a mix of stock sales and drop shipments. We would expect their drop ship share to average around 50%.',
    ],
    [
      213,
      'Our company has 4730 customers of this type that are buying today, with an average spend of $94,236. This account buys only $379 each year, and they only purchase 5 of our product categories.',
      'Our company has 4730 customers of this type that are buying today, with an average spend of $94,236 over the last two years. This account buys only $379 over the last two years, and they only purchase 5 of our product categories.',
    ],
    [
      304,
      'This account has placed 17 orders which were sold at a negative margin. $142,353 worth of products were sold for only $137,104 which resulted in a net loss of $5,249. The typical sales price for these items should be $173,910.',
      'This account has placed 17 orders which were sold at a negative margin over the last two years. $142,353 worth of products were sold for only $137,104 which resulted in a net loss of $5,249. The typical sales price for these items should be $173,910.',
    ],
    [
      306,
      'This customer has placed 104 orders which were sold at a gross margin below $25. $14,558 worth of products were sold for only $16,501, a gross profit of $19 per order. To handle these costs the company incurred $2,600.',
      'This customer has placed 104 orders over the last two years which were sold at a gross margin below $25. $14,558 worth of products were sold for only $16,501, a gross profit of $19 per order.',
    ],
    [
      308,
      'This account places a significant amount of large project jobs (>$10,000). In the last year 100% of their purchases were large jobs - $15,374 worth of goods. We would expect more stock orders to support these large transactions. Our model suggests there could be as much as $9,225 worth of incremental opportunity in stock sales.',
      'This account places a significant amount of large project jobs (>$10,000). In the last year 100% of their purchases were large jobs - $15,374 worth of goods. We would expect more stock orders to support these large transactions.',
    ],
    [
      404,
      'There has been $2,384 over ride sales orders placed for this account, at an average margin rate of 28.3%. This amounted to 25.8% of the annual revenue. Their non over ride average margin is 41.2%. Overrides should only be used in extreme pricing challenged situations. This over ride discount amounted to $309 of lost profitability.',
      'There has been $2,384 over ride sales orders placed for this account, at an average margin rate of 28.3%. This amounted to 25.8% of the annual revenue. Overrides should only be used in extreme pricing challenged situations.',
    ],
    [
      406,
      'This customer purchased $59,024 worth of Copper Building Wire-Thhn-T90-Str at a margin rate of 5.4% in the last quarter. Prior to that their average margin rate in this product line was 7.7% on purchases of $39,472. This drop in pricing should be reviewed.',
      'This customer purchased $59,024 worth of Copper Building Wire-Thhn-T90-Str at a margin rate of 5.4% in the last quarter. Prior to that their average margin rate in this product line was 7.7% on purchases of $39,472 over the previous three quarters. This drop in pricing should be reviewed.',
    ],
    [
      407,
      'This account has had 37.3% of their orders sold at overridden pricing. This pricing method was used on $7,943 worth of orders. Our goal is to use system pricing as frequently as possible and to only move from it when necessary.',
      'This account has had orders sold at overridden pricing. This pricing method was used on $7,943 worth of orders. Our goal is to use system pricing as frequently as possible and to only move from it when necessary.',
    ],
  ];

  cases.push(
    [
      402,
      'This customer had an average gross margin rate of 6.9% in the last quarter. Prior to that their average margin rate was 11.8%. The drop equated to a loss of $21,953 in net profits last quarter (their purchases were $447,062).',
      'This customer had an average gross margin rate of 6.9% in the last quarter. Prior to that their average margin rate over the previous three quarters was 11.8%. The drop equated to a loss of $21,953 in net profits last quarter (their purchases were $447,062).',
    ],
    [
      413,
      'This account has 99.4% of their sales in items ordered 6 or fewer times each year. They are a goal to be a high margin account for this reason. Currently their gross margin is 24.6% on sales of $64,962. Our target would be at least 28.0%.',
      'This account has 99.4% of their sales in items ordered 6 or fewer times each year. They are a goal to be a high margin account for this reason. Our target would be at least 28.0%.',
    ],
  );
  // a margin in the thousands carries a separator
  cases.push([
    413,
    'They are a goal to be a high margin account for this reason. Currently their gross margin is -2,358.5% on sales of $1,456. Our target would be at least 28.0%.',
    'They are a goal to be a high margin account for this reason. Our target would be at least 28.0%.',
  ]);

  cases.push(
    [
      705,
      'Their range of items purchased is lower than average for customers of their type. Average customers typically buy 123 items, and best in class customers buy 613 different skus. They have been active accounts for 6 of the last 8 quarters.',
      'Their range of items purchased is lower than average for customers of their type. Average customers typically buy 123 items over the last two years, and best in class customers buy 613 different skus. They have been active in 6 of the last 8 quarters.',
    ],
    [
      706,
      'They have placed 3 single item or low dollar orders, which is 50% of their total orders.',
      'They have placed 3 single item or low dollar orders in the last year, which is 50% of their total orders.',
    ],
  );
  // a margin below zero is written with its sign, which a simpler pattern misses
  cases.push([
    404,
    'This amounted to 29.4% of the annual revenue. Their non over ride average margin is -17.5%. Overrides should only be used in extreme pricing challenged situations.',
    'This amounted to 29.4% of the annual revenue. Overrides should only be used in extreme pricing challenged situations.',
  ]);

  for (const [channel, text, served] of cases) {
    it(`serves ${channel} with only the wrong clause cut or the period added, and changes nothing a second time`, () => {
      expect(servedText(channel, text)).toBe(served);
      expect(servedText(channel, served)).toBe(served);
    });
  }
});

// 503's order count is 502's product count on every account, and 505 divides sales by it
describe('templates that are not served at all', () => {
  it('drops 503 and 505 and keeps their neighbours', () => {
    expect(isServed(503)).toBe(false);
    expect(isServed(505)).toBe(false);
    for (const kept of [302, 502, 504, 506]) expect(isServed(kept)).toBe(true);
  });
});

// the briefing calls the month's largest opening a sale drop whatever it is, when it can be lost margin on a record month
describe('the largest opportunity this month', () => {
  const said = (figure: string): string =>
    `The Data Whispers engine suggests the largest opportunity is recovering a sale drop of ${figure} this month.`;

  it('is lost profit when the month lost margin by exactly that much', () => {
    const month = [
      {
        channelId: 105,
        text: "This account's average margin decreased from 22% to 15%. With sales this month of $93,418, this was a profit loss of $6,412. We should strive to hold pricing where we can",
      },
      { channelId: 110, text: 'Sales increased in Plumbing Supplies this month by 976%.' },
    ];
    expect(largestThisMonth(said('$6,412'), month)).toBe(
      'The Data Whispers engine suggests the largest opportunity is recovering $6,412 of profit lost this month, when their average margin fell from 22% to 15%.',
    );
  });

  it('is the groups that fell when the month has groups below their usual month', () => {
    const month = [
      {
        channelId: 109,
        text: 'Sales for Plumbing Supplies decreased by 93%. This month sales were $52,122. Average monthly purchases are typically $730,409.',
      },
    ];
    expect(largestThisMonth(said('$678,288'), month)).toBe(
      'The Data Whispers engine suggests the largest opportunity is winning back $678,288 of sales this month in the product groups that fell below their usual month.',
    );
  });

  it('matches a margin loss written in cents to the same loss in whole dollars', () => {
    const month = [{ channelId: 105, text: 'average margin decreased from 22% to 15%. this was a profit loss of $6,412.40.' }];
    expect(largestThisMonth(said('$6,412'), month)).toContain('recovering $6,412 of profit lost this month');
  });

  it('is named only by its size when neither row accounts for it', () => {
    expect(largestThisMonth(said('$1,000'), [])).toBe(
      'The Data Whispers engine suggests the largest opportunity is worth $1,000 this month.',
    );
  });

  it('leaves a margin loss of another size alone and any other sentence untouched', () => {
    const month = [{ channelId: 105, text: 'average margin decreased from 22% to 15%. this was a profit loss of $9,999.' }];
    expect(largestThisMonth(said('$6,412'), month)).toContain('worth $6,412 this month');
    expect(largestThisMonth('They have placed 53 orders.', month)).toBe('They have placed 53 orders.');
  });
});
