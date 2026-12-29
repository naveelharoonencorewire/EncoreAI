import type { WhisperCategory } from '@nudge/shared';
import type {
  CustomerRecord,
  FrequentItemRow,
  GroupPerformanceRow,
  ItemBreadthRow,
  LapsedItemRow,
  MarginRiskRow,
  ModelGapRow,
  MonthlyGroupRow,
  MonthlyRow,
  PeerItemRow,
  PeriodItemRow,
  PriceMethodRow,
  ReorderPointRow,
  UnagreedItemRow,
} from '../data-provider';
import type { RevenueRaw } from '../revenue-facts';
import type { TrendRaw } from '../trend-facts';
import type { ItemRaw } from '../item-facts';
import type { HistoryRow, InvoiceLine } from '../history-facts';
import type { ReturnsRaw } from '../returns-facts';

// SrcMaxDate.MaxDate for this fixture set
export const AS_OF = 'June 2025';
export const AS_OF_DATE = '2025-06-30';

// fixed so a returns date in a fixture is the same on every run, which a relative one would not be
export const MOCK_AS_OF_DATE = '2025-06-30T00:00:00Z';

export const CUSTOMERS: CustomerRecord[] = [
  {
    custId: 1,
    name: 'Williams Collective',
    customerType: 'Government',
    accountNumber: '209245-03',
    aliases: ['williams', 'williams collective'],
  },
  {
    custId: 165,
    name: 'Hollis Partners',
    customerType: 'Industrial',
    accountNumber: '311807-01',
    aliases: ['hollis', 'hollis partners'],
  },
  { custId: 184, name: 'Singleton Company', customerType: 'Engineering', accountNumber: null, aliases: ['singleton', 'singleton company'] },
];

export const GROUP_STOPS: Array<{ custId: number; group: string; before: number; lastBought: string }> = [
  { custId: 1, group: 'Lighting Controls', before: 18_400, lastBought: '2024-06-14' },
  { custId: 165, group: 'Enclosures', before: 9_250, lastBought: '2024-05-02' },
];

export const QUOTES: Array<{ id: number; custId: number; value: number; text: string }> = [
  {
    id: 9001,
    custId: 1,
    value: 52_520,
    text: 'This account has an open quotation with Peter Company in the amount of $52,520 created on 4/13/2025. Please confirm the project status.',
  },
  {
    id: 9002,
    custId: 165,
    value: 16_642,
    text: 'This account has an open quotation with Klinger Collective in the amount of $16,642 created on 4/14/2025. Please confirm the project status.',
  },
  {
    id: 9003,
    custId: 1,
    value: 5_147,
    text: 'This account has an open quotation with Bittner Group in the amount of $5,147 created on 4/16/2025. Please confirm the project status.',
  },
];

export interface Seed {
  channelId: number;
  channelDescription: string;
  category: WhisperCategory;
  text: string;
  shortText: string;
  productCategory?: string;
  opportunityGap?: number;
  realisticOpportunity?: number;
  revenueImpact?: number;
  grossProfitImpact?: number;
  rank?: number;
}

// keyed by cust_id, mirroring NudgeWhispers.SystemCustID
export const SEEDS: Record<number, Seed[]> = {
  1: [
    {
      channelId: 203,
      channelDescription: 'Reversing Sales Declines in Product Lines',
      category: 'Revenue',
      text: 'Sales of Power Generation were $3,641 in the most recent quarter. The previous quarter they were $12,884, so the line is falling away.',
      shortText: 'Power Generation dropped to $3,641 this quarter from $12,884.',
      productCategory: 'Power Generation',
      realisticOpportunity: 80269,
      revenueImpact: 80269,
      rank: 1,
    },
    {
      channelId: 501,
      channelDescription: 'Drop in Major Product Group',
      category: 'Trending',
      text: 'Their quarterly purchases of Lighting were $11,440. A year ago their quarterly purchases were $28,713.',
      shortText: 'Lighting is down to $11,440 a quarter from $28,713 a year ago.',
      productCategory: 'Lighting',
      revenueImpact: 69554,
      rank: 2,
    },
    {
      channelId: 201,
      channelDescription: 'Wallet Share Expansion',
      category: 'Revenue',
      text: 'The customer is buying $0 of Electronics, but could buy $33,747 more per year based on what similar customers purchase.',
      shortText: 'They buy no Electronics but could take $33,747 a year.',
      productCategory: 'Electronics',
      // the gap the text quotes, where the realistic figure runs lower against live data
      opportunityGap: 33747,
      realisticOpportunity: 40496,
      revenueImpact: 40496,
      rank: 3,
    },
    {
      channelId: 102,
      channelDescription: 'Decrease in Sales beyond Normal',
      category: 'Monthly',
      text: 'Sales of Lighting fell to $2,900 last month against a normal month of $9,400 for this account.',
      shortText: 'Lighting fell to $2,900 last month from a normal $9,400.',
      productCategory: 'Lighting',
      rank: 6,
    },
    {
      channelId: 108,
      channelDescription: 'New Product Group Business',
      category: 'Monthly',
      text: 'They bought Wire Management for the first time last month, $1,150 across 4 orders.',
      shortText: 'They bought Wire Management for the first time last month, $1,150.',
      productCategory: 'Wire Management',
      rank: 7,
    },
    {
      channelId: 411,
      channelDescription: 'Profit eating account',
      category: 'Pricing',
      text: 'This account had a gross margin of 11.5% on sales of $323,081 in the last 12 months, well below the target for its group.',
      shortText: 'Gross margin is 11.5% on $323,081 of sales, below target.',
      grossProfitImpact: 26064,
      rank: 4,
    },
    {
      channelId: 302,
      channelDescription: 'Large Number of Small Orders',
      category: 'Operations',
      text: 'They placed 212 orders under $250 in the last 12 months, which costs more to process than they return.',
      shortText: 'They placed 212 orders under $250 in the last year.',
      rank: 5,
    },
    {
      channelId: 701,
      channelDescription: 'Sales performance statement',
      category: 'Briefing',
      text: 'Annual sales are $323,081, down 8.2% against the prior 12 months.',
      shortText: 'Annual sales are $323,081, down 8.2%.',
    },
    // their engine writes one row per topic and the real entities carry eight, so one would model a briefing nobody would recognise
    {
      channelId: 703,
      channelDescription: 'Product line coverage',
      category: 'Briefing',
      text: 'They buy 3 of the 19 product lines we offer that suit their customer type.',
      shortText: 'They buy 3 of the 19 lines that suit them.',
    },
    {
      channelId: 706,
      channelDescription: 'Order profile',
      category: 'Briefing',
      text: 'They placed 87 single item or low dollar orders, which is 94% of their total orders.',
      shortText: 'They placed 87 small orders, 94% of the total.',
    },
  ],
  165: [
    {
      channelId: 201,
      channelDescription: 'Wallet Share Expansion',
      category: 'Revenue',
      text: 'The customer is buying $196,077 of Lighting, but could buy $110,601 more per year based on what similar customers purchase.',
      shortText: 'Lighting could grow by $110,601 a year.',
      productCategory: 'Lighting',
      opportunityGap: 110601,
      realisticOpportunity: 15074,
      revenueImpact: 15074,
      rank: 1,
    },
    {
      channelId: 405,
      channelDescription: 'Low Margin & Low Demand Sales',
      category: 'Pricing',
      text: 'This customer purchased only $161,546 in product Plumbing Supplies at low margin, so the line is not earning its place.',
      shortText: 'Plumbing Supplies is $161,546 at low margin.',
      productCategory: 'Plumbing Supplies',
      grossProfitImpact: 16154,
      rank: 2,
    },
  ],
  184: [
    {
      channelId: 506,
      channelDescription: 'Drop in Overall Sales',
      category: 'Trending',
      text: 'Overall sales fell to $74,767 over the last quarter, from $96,233 the quarter before.',
      shortText: 'Overall sales fell to $74,767 from $96,233.',
      revenueImpact: 21466,
      rank: 1,
    },
  ],
};

// chosen to agree with the whisper seeds where they overlap, so a briefing and a summary never contradict
export const REVENUE: Record<number, RevenueRaw> = {
  1: {
    currentAnnualSales: 323081,
    previousAnnualSales: 351940,
    activeQuarters: 8,
    totalOrders: 486,
    averageOrderValue: 665,
    normalOrders: 180,
    largeOrders: 4,
    largeOrderSales: 58000,
    smallOrders: 88,
    smallOrderSales: 9800,
    singleItemOrders: 240,
    singleItemOrderSales: 121000,
    negativeMarginOrders: 6,
    negativeMarginOrderSales: 4200,
    lowMarginOrders: 80,
    lowMarginOrderSales: 123650,
    lowProfitOrders: 15,
    lowProfitOrderSales: 2590,
    grossProfit: 37154,
    grossMarginRate: 0.115,
    previousGrossProfit: 39417,
    previousGrossMarginRate: 0.112,
    // kept equal to the PRODUCT_GROUPS list below, the way the live counts agree with the category table, so if the list changes these change with it
    productGroupsPurchased: 10,
    potentialProductGroups: 18,
    numItemsPurchased: 1350,
    salesFromStock: 0.85,
    salesDropShipped: 0.15,
    // the bands sum to the item count and the sales, the way the live table does, so a share worked out here is a real share
    velocityItems: { monthlyA: 120, bimonthlyB: 60, quarterlyC: 180, semiAnnualD: 400, annualN: 590 },
    velocitySales: { monthlyA: 180000, bimonthlyB: 60000, quarterlyC: 40000, semiAnnualD: 30000, annualN: 13081 },
  },
  165: {
    currentAnnualSales: 612340,
    previousAnnualSales: 588900,
    activeQuarters: 8,
    totalOrders: 940,
    averageOrderValue: 651,
    normalOrders: 400,
    largeOrders: 20,
    largeOrderSales: 210000,
    smallOrders: 210,
    smallOrderSales: 15000,
    singleItemOrders: 305,
    singleItemOrderSales: 98000,
    negativeMarginOrders: 12,
    negativeMarginOrderSales: 8300,
    lowMarginOrders: 60,
    lowMarginOrderSales: 88000,
    lowProfitOrders: 22,
    lowProfitOrderSales: 6100,
    grossProfit: 110221,
    grossMarginRate: 0.18,
    previousGrossProfit: 100113,
    previousGrossMarginRate: 0.17,
    productGroupsPurchased: 12,
    potentialProductGroups: 16,
    numItemsPurchased: 880,
    salesFromStock: 0.6,
    salesDropShipped: 0.4,
    velocityItems: { monthlyA: 210, bimonthlyB: 90, quarterlyC: 140, semiAnnualD: 200, annualN: 240 },
    velocitySales: { monthlyA: 400000, bimonthlyB: 120000, quarterlyC: 50000, semiAnnualD: 30000, annualN: 12340 },
  },
  184: {
    currentAnnualSales: 342880,
    previousAnnualSales: 401220,
    activeQuarters: 7,
    totalOrders: 512,
    averageOrderValue: 670,
    normalOrders: 190,
    largeOrders: 6,
    largeOrderSales: 61000,
    smallOrders: 96,
    smallOrderSales: 8200,
    singleItemOrders: 210,
    singleItemOrderSales: 76000,
    negativeMarginOrders: 3,
    negativeMarginOrderSales: 2100,
    lowMarginOrders: 44,
    lowMarginOrderSales: 57000,
    lowProfitOrders: 9,
    lowProfitOrderSales: 1800,
    grossProfit: 51432,
    grossMarginRate: 0.15,
    previousGrossProfit: 58177,
    previousGrossMarginRate: 0.145,
    productGroupsPurchased: 8,
    potentialProductGroups: 13,
    numItemsPurchased: 640,
    salesFromStock: 0.7,
    salesDropShipped: 0.3,
    velocityItems: { monthlyA: 30, bimonthlyB: 25, quarterlyC: 105, semiAnnualD: 220, annualN: 260 },
    velocitySales: { monthlyA: 60000, bimonthlyB: 28000, quarterlyC: 90000, semiAnnualD: 100000, annualN: 64880 },
  },
};

// the change values are deltas of this period minus the prior one
export const TREND: Record<number, TrendRaw> = {
  1: {
    lastYearSales: 323081,
    previousYearSales: 351940,
    yoySalesChange: -28859,
    lastMonthSales: 15631,
    previousMonthSales: 45574,
    momSalesChange: -29943,
  },
  165: {
    lastYearSales: 612340,
    previousYearSales: 588900,
    yoySalesChange: 23440,
    lastMonthSales: 52000,
    previousMonthSales: 48000,
    momSalesChange: 4000,
  },
  184: {
    lastYearSales: 342880,
    previousYearSales: 401220,
    yoySalesChange: -58340,
    lastMonthSales: 26000,
    previousMonthSales: 31000,
    momSalesChange: -5000,
  },
};

// codes carrying real prefixes, kept apart from ITEMS so the top and smallest lists already asserted elsewhere do not move
export const LINE_ITEMS: Record<number, ItemRaw[]> = {
  1: [
    {
      productCategory: 'Control',
      itemCode: 'SQD -GV1G09',
      itemDescription: null,
      annualSales: 4200,
      annualQty: 12,
      annualInvoices: 4,
      annualGpRate: 0.22,
    },
    {
      productCategory: 'Control',
      itemCode: 'SIEM-3SU10510AB400AA0',
      itemDescription: null,
      annualSales: 2600,
      annualQty: 40,
      annualInvoices: 6,
      annualGpRate: 0.25,
    },
    {
      productCategory: 'Control',
      itemCode: 'ZZZZ-UNMAPPED-1',
      itemDescription: null,
      annualSales: 9000,
      annualQty: 1,
      annualInvoices: 1,
      annualGpRate: 0.1,
    },
    {
      productCategory: 'Enclosures',
      itemCode: 'RTL -1077500',
      itemDescription: null,
      annualSales: 3100,
      annualQty: 3,
      annualInvoices: 2,
      annualGpRate: 0.2,
    },
  ],
  165: [
    {
      productCategory: 'Control',
      itemCode: 'SIEM-3RT20151BB41',
      itemDescription: null,
      annualSales: 1900,
      annualQty: 20,
      annualInvoices: 5,
      annualGpRate: 0.24,
    },
    {
      productCategory: 'Control',
      itemCode: 'TELE-XS618B1PAL2',
      itemDescription: null,
      annualSales: 800,
      annualQty: 8,
      annualInvoices: 2,
      annualGpRate: 0.3,
    },
  ],
  // an account nobody in the fixtures holds, so it is only ever reached by the whole-distributor read
  999: [
    {
      productCategory: 'Enclosures',
      itemCode: 'RTL -8620500',
      itemDescription: null,
      annualSales: 12000,
      annualQty: 10,
      annualInvoices: 5,
      annualGpRate: 0.2,
    },
    {
      productCategory: 'Enclosures',
      itemCode: 'ABB -PSC4D6',
      itemDescription: null,
      annualSales: 5000,
      annualQty: 5,
      annualInvoices: 2,
      annualGpRate: 0.2,
    },
    {
      productCategory: 'Lighting Controls',
      itemCode: 'WAGO-750-8212',
      itemDescription: null,
      annualSales: 7000,
      annualQty: 7,
      annualInvoices: 3,
      annualGpRate: 0.28,
    },
    {
      productCategory: 'Lighting Controls',
      itemCode: 'LTFS-LFC-1',
      itemDescription: null,
      annualSales: 2200,
      annualQty: 30,
      annualInvoices: 9,
      annualGpRate: 0.31,
    },
  ],
};

// line items per customer and SKU, where the real ItemDescription is just the code so these carry a category and a code the way the real rows do
export const ITEMS: Record<number, ItemRaw[]> = {
  1: [
    {
      productCategory: 'Plumbing Supplies',
      itemCode: '4325394',
      itemDescription: null,
      annualSales: 30641,
      annualQty: 8,
      annualInvoices: 8,
      annualGpRate: 0.09,
    },
    {
      productCategory: 'Power Generation',
      itemCode: '24883',
      itemDescription: null,
      annualSales: 26758,
      annualQty: 87000,
      annualInvoices: 14,
      annualGpRate: 0.04,
    },
    {
      productCategory: 'Lighting',
      itemCode: 'LT-5521',
      itemDescription: null,
      annualSales: 15055,
      annualQty: 35,
      annualInvoices: 1,
      annualGpRate: 0.12,
    },
    {
      productCategory: 'Electronics',
      itemCode: 'EL-9082',
      itemDescription: null,
      annualSales: 9800,
      annualQty: 120,
      annualInvoices: 6,
      annualGpRate: 0.21,
    },
    {
      productCategory: 'Fasteners',
      itemCode: 'FS-3310',
      itemDescription: null,
      annualSales: 6400,
      annualQty: 950,
      annualInvoices: 22,
      annualGpRate: 0.31,
    },
    // both Plumbing Supplies and Building Supplies exist, so a spoken "supplies" is genuinely ambiguous and has to be asked about
    {
      productCategory: 'Building Supplies',
      itemCode: 'BS-1180',
      itemDescription: null,
      annualSales: 607,
      annualQty: 60,
      annualInvoices: 4,
      annualGpRate: 0.16,
    },
  ],
  165: [
    {
      productCategory: 'Lighting',
      itemCode: 'LT-2200',
      itemDescription: null,
      annualSales: 196077,
      annualQty: 4200,
      annualInvoices: 40,
      annualGpRate: 0.19,
    },
    {
      productCategory: 'Plumbing Supplies',
      itemCode: 'PL-8100',
      itemDescription: null,
      annualSales: 161546,
      annualQty: 3100,
      annualInvoices: 28,
      annualGpRate: 0.08,
    },
    {
      productCategory: 'Electrical',
      itemCode: 'EC-4400',
      itemDescription: null,
      annualSales: 42000,
      annualQty: 800,
      annualInvoices: 15,
      annualGpRate: 0.22,
    },
  ],
  184: [
    {
      productCategory: 'Machinery',
      itemCode: 'MC-7700',
      itemDescription: null,
      annualSales: 74767,
      annualQty: 12,
      annualInvoices: 9,
      annualGpRate: 0.18,
    },
    {
      productCategory: 'Tooling',
      itemCode: 'TL-1200',
      itemDescription: null,
      annualSales: 33000,
      annualQty: 450,
      annualInvoices: 20,
      annualGpRate: 0.25,
    },
  ],
};

// codes sharing a prefix and categories of several words, read only by the item totals and kept apart from ITEMS so no list asserted elsewhere moves
export const TOTALLED_ITEMS: Record<number, ItemRaw[]> = {
  1: [
    ['WIRE/COPPER', 'THHN4', 3120.55, 600, 2],
    ['WIRE/COPPER', 'THHN10WHT', 2290, 2000, 5],
    ['WIRE/COPPER', 'THHN12BLK', 1805.3, 2500, 6],
    ['WIRE/COPPER', 'THHN12WHT', 1210.4, 1800, 4],
    ['WIRE/COPPER', 'THHN12RED', 640.15, 900, 3],
    ['WIRE/COPPER', 'THHN12GRN', 520.5, 700, 2],
    ['GENERATORS', 'GNR7171', 2400, 1, 1],
    ['WIRE/COPPER', 'SOL12CU', 455.2, 500, 1],
    ['WIRE/ALUMINUM', 'XHHW2AL', 980, 400, 2],
    ['MISC WIRE/THHN', 'MW-1450', 410, 1000, 2],
  ].map(([productCategory, itemCode, annualSales, annualQty, annualInvoices]) => ({
    productCategory: productCategory as string,
    itemCode: itemCode as string,
    itemDescription: null,
    annualSales: annualSales as number,
    annualQty: annualQty as number,
    annualInvoices: annualInvoices as number,
    annualGpRate: 0.2,
  })),
};

export const HISTORY: Record<number, Record<string, HistoryRow[]>> = {
  1: {
    '4325394': [
      { date: '2025-06-15', invoiceNumber: 'S4789497', qty: 2, sales: 7660 },
      { date: '2025-03-10', invoiceNumber: 'S4321100', qty: 3, sales: 11490 },
      { date: '2024-11-22', invoiceNumber: 'S3980012', qty: 3, sales: 11491 },
    ],
    'LT-5521': [
      { date: '2025-05-02', invoiceNumber: 'S4650221', qty: 20, sales: 8600 },
      { date: '2025-01-18', invoiceNumber: 'S4102889', qty: 15, sales: 6455 },
    ],
  },
};

export const INVOICES: Record<number, Record<string, InvoiceLine[]>> = {
  1: {
    S4789497: [
      { itemCode: '4325394', category: 'Plumbing Supplies', qty: 2, sales: 7660 },
      { itemCode: '24883', category: 'Power Generation', qty: 5000, sales: 1540 },
      { itemCode: 'EL-9082', category: 'Electronics', qty: 40, sales: 3200 },
    ],
  },
};

export const RETURNS: Record<number, ReturnsRaw> = {
  1: { numReturns: 61, valueReturns: 24441 },
  165: { numReturns: 12, valueReturns: 5230 },
  184: { numReturns: 4, valueReturns: 1180 },
};

export const RETURN_LINES: Record<number, { name: string; count: number; value: number; daysAgo: number }[]> = {
  1: [
    { name: 'Contactor 40A', count: 28, value: 11200, daysAgo: 20 },
    { name: 'Enclosure 12x10', count: 21, value: 8400, daysAgo: 95 },
    { name: 'Relay Base', count: 12, value: 4841, daysAgo: 200 },
  ],
  165: [
    { name: 'Sensor Bracket', count: 9, value: 3900, daysAgo: 45 },
    { name: 'Cable Gland', count: 3, value: 1330, daysAgo: 150 },
  ],
  184: [{ name: 'Terminal Block', count: 4, value: 1180, daysAgo: 300 }],
};

// a different line leads on each metric, so a ranking that ignored the sort would be caught
export const PERIOD_ITEMS: Record<number, PeriodItemRow[]> = {
  1: [
    { code: 'PLM-1042', group: 'Plumbing Supplies', sales: 24_000, units: 310, orders: 12 },
    { code: 'LGT-2201', group: 'Lighting', sales: 18_500, units: 400, orders: 9 },
    { code: 'PWR-7781', group: 'Power Generation', sales: 9_200, units: 22, orders: 15 },
  ],
};

export const LAPSED_ITEMS: Record<number, LapsedItemRow[]> = {
  1: [
    { code: 'LGT-9903', group: 'Lighting', wasWorth: 14_800, lastBought: '2025-03-18' },
    { code: 'PLM-4417', group: 'Plumbing Supplies', wasWorth: 6_200, lastBought: '2025-05-02' },
  ],
};

export const REORDER_POINTS: Record<number, ReorderPointRow[]> = {
  1: [
    { productId: 9101, code: 'WM-3310', group: 'Wire Management', orders: 17, sales: 42_300, lastBought: '2025-04-11', anchor: AS_OF_DATE },
    { productId: 9102, code: 'LGT-9903', group: 'Lighting', orders: 16, sales: 21_900, lastBought: '2025-03-18', anchor: AS_OF_DATE },
  ],
};

export const PEER_ITEM_GAPS: Record<number, PeerItemRow[]> = {
  1: [
    { code: 'LGT-2201', group: 'Lighting', sales: 18_500, ownMargin: 0.16, peerMargin: 0.24, peerAccounts: 20 },
    { code: 'PLM-1042', group: 'Plumbing Supplies', sales: 24_000, ownMargin: 0.2, peerMargin: 0.223, peerAccounts: 7 },
  ],
};

export const UNAGREED_ITEMS: Record<number, UnagreedItemRow[]> = {
  1: [
    { code: 'PWR-7781', group: 'Power Generation', sales: 31_000, orders: 14 },
    { code: 'TLS-8890', group: 'Tools', sales: 4_400, orders: 21 },
  ],
};

export const MONTHLY: Record<number, MonthlyRow> = {
  1: {
    sales: [92_000, 88_000, 95_000, 91_000, 87_000, 90_000, 84_000, 93_000, 89_000, 96_000, 94_000, 85_000],
    costs: [74_000, 71_000, 77_000, 74_000, 71_000, 73_000, 68_000, 76_000, 72_000, 78_000, 77_000, 70_000],
  },
  165: {
    sales: [11_000, 10_400, 9_800, 9_200, 9_000, 8_600, 8_800, 8_400, 8_200, 8_000, 7_900, 7_700],
    costs: [8_140, 7_800, 7_448, 7_084, 6_975, 6_708, 6_952, 6_636, 6_560, 6_400, 6_399, 6_237],
  },
};

export const MONTHLY_BY_GROUP: Record<number, MonthlyGroupRow[]> = {
  1: [
    {
      name: 'Plumbing Supplies',
      sales: [50_000, 48_000, 52_000, 49_000, 47_000, 49_000, 45_000, 51_000, 48_000, 53_000, 52_000, 46_000],
      costs: [40_000, 38_400, 41_600, 39_200, 37_600, 39_200, 36_000, 40_800, 38_400, 42_400, 41_600, 36_800],
    },
    {
      name: 'Lighting',
      sales: [32_000, 31_000, 33_000, 32_000, 31_000, 31_000, 30_000, 32_000, 31_000, 33_000, 32_000, 30_000],
      costs: [26_880, 26_040, 27_720, 26_880, 26_040, 26_040, 25_200, 26_880, 26_040, 27_720, 26_880, 25_200],
    },
    {
      name: 'Power Generation',
      sales: [10_000, 9_000, 10_000, 10_000, 9_000, 10_000, 9_000, 10_000, 10_000, 10_000, 10_000, 9_000],
      costs: [7_800, 7_020, 7_800, 7_800, 7_020, 7_800, 7_020, 7_800, 7_800, 7_800, 7_800, 7_020],
    },
  ],
};

export const MARGIN_RISK: Record<number, MarginRiskRow> = {
  1: { belowTriggerSales: 124_471, belowTriggerProfit: 15_835, profitRate: 0.127223 },
};

export const MODEL_GAPS: Record<number, ModelGapRow[]> = {
  1: [
    { name: 'Lighting', currentProfit: 64_000, modelProfit: 78_000, sales: 400_000 },
    { name: 'Plumbing Supplies', currentProfit: 120_000, modelProfit: 126_000, sales: 600_000 },
    // already ahead of the model, so a test can prove a negative gap is not read as a shortfall
    { name: 'Power Generation', currentProfit: 22_000, modelProfit: 19_000, sales: 100_000 },
  ],
};

// the sales figures line up with PRODUCT_GROUPS above so a test can compare the two answers without them disagreeing
export const GROUP_PERFORMANCE: Record<number, GroupPerformanceRow[]> = {
  1: [
    {
      name: 'Plumbing Supplies',
      sales: 600_000,
      costs: 480_000,
      grossProfit: 120_000,
      items: 210,
      currentYear: 600_000,
      previousYear: 520_000,
    },
    { name: 'Lighting', sales: 400_000, costs: 336_000, grossProfit: 64_000, items: 180, currentYear: 400_000, previousYear: 580_000 },
    { name: 'Power Generation', sales: 100_000, costs: 78_000, grossProfit: 22_000, items: 40, currentYear: 100_000, previousYear: 96_000 },
    { name: 'Tools', sales: 3_200, costs: 2_600, grossProfit: 600, items: 12, currentYear: 3_200, previousYear: 3_100 },
  ],
  165: [
    { name: 'Lighting', sales: 90_000, costs: 72_000, grossProfit: 18_000, items: 55, currentYear: 90_000, previousYear: 101_000 },
    { name: 'Tools', sales: 12_000, costs: 9_400, grossProfit: 2_600, items: 20, currentYear: 12_000, previousYear: 8_000 },
  ],
};

export const PRICE_METHOD: Record<number, PriceMethodRow> = {
  1: {
    totalSales: 1_107_600,
    normalSales: 147_600,
    agreementSales: 830_000,
    overrideSales: 130_000,
    normalCost: 97_400,
    agreementCost: 639_100,
    overrideCost: 99_900,
    overrideItems: 197,
    agreementItems: 798,
  },
  165: {
    totalSales: 102_000,
    normalSales: 102_000,
    agreementSales: 0,
    overrideSales: 0,
    normalCost: 81_600,
    agreementCost: 0,
    overrideCost: 0,
    overrideItems: 0,
    agreementItems: 0,
  },
};

export const ITEM_BREADTH: Record<number, ItemBreadthRow> = {
  1: { items: 538, peerAverage: 610, peerGood: 890, aboveAverage: false, aboveGood: false, cohort: 'OEM-Material Handling' },
  165: { items: 96, peerAverage: 2.38, peerGood: 6.98, aboveAverage: true, aboveGood: true, cohort: 'No Type Listed-' },
};

export const FREQUENT_ITEMS: Record<number, FrequentItemRow[]> = {
  1: [
    { code: 'PLM-1042', group: 'Plumbing Supplies', orders: 41, sales: 4_100 },
    { code: 'LGT-2201', group: 'Lighting', orders: 33, sales: 9_900 },
    { code: 'TLS-8890', group: 'Tools', orders: 28, sales: 1_400 },
  ],
  165: [{ code: 'LGT-2201', group: 'Lighting', orders: 14, sales: 3_200 }],
};

export const ITEM_CATEGORIES: Record<string, string> = {
  '176040': 'Lighting',
  '22321': 'Lighting',
  '4316934': 'Plumbing Supplies',
  '13448': 'Manufacturing Components',
};

// name, buying, annual target, ordered as the live query returns them
export const PRODUCT_GROUPS: Record<number, Array<[string, boolean, number, number]>> = {
  1: [
    ['Plumbing Supplies', true, 600_000, 180000],
    ['Lighting', true, 400_000, 90000],
    ['Power Generation', true, 100_000, 30000],
    ['Manufacturing Components', true, 9_400, 12000],
    ['Building Supplies', true, 4_400, 6000],
    ['Tools', true, 3_200, 3000],
    ['Safety Equipment', true, 1_200, 2081],
    ['Cleaning Equipment', true, 400, 400],
    ['Processing Machinery', true, 400, 400],
    ['Lubricants', true, 200, 400],
    ['Electronics', false, 67_000, 0],
    ['Telecommunications', false, 24_000, 0],
    ['Distribution Equipment', false, 5_700, 0],
    ['Industrial Production', false, 2_900, 0],
    ['Testing Equipment', false, 2_200, 0],
    ['Engineering Services', false, 2_200, 0],
    ['Published Products', false, 600, 0],
    ['Elastomeric Materials', false, 0, 0],
  ],
  // twelve bought of sixteen, matching the REVENUE row above, where the middle of the list is filler so the counts hold
  165: [
    ['Lighting', true, 400_000, 90000],
    ['Plumbing Supplies', true, 300_000, 180000],
    ['Tools', true, 42_000, 3000],
    ['Safety Equipment', true, 8_000, 2081],
    ['Power Generation', true, 30_000, 30000],
    ['Building Supplies', true, 12_000, 6000],
    ['Cleaning Equipment', true, 6_000, 400],
    ['Lubricants', true, 3_000, 400],
    ['Processing Machinery', true, 2_500, 400],
    ['Manufacturing Components', true, 2_000, 12000],
    ['Testing Equipment', true, 1_500, 400],
    ['Published Products', true, 900, 400],
    ['Electronics', false, 15_000, 0],
    ['Telecommunications', false, 9_000, 0],
    ['Distribution Equipment', false, 4_000, 0],
    ['Engineering Services', false, 1_100, 0],
  ],
};
