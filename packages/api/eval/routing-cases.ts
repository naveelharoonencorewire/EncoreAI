import type { IntentName, JobFacts, ResearchNeeds, UnsupportedTopic } from '@nudge/shared';

export interface RoutingCase {
  id: string;
  text: string;
  activeCustomer?: string;
  // turns before this one as code records them, and the note of what the rep is after, so a case can be a short conversation
  earlier?: { asked: string; got: string; account?: string }[];
  note?: string;
  // what the rep has said about a job at the active customer, held as the conversation note holds it
  job?: JobFacts;
  expect: {
    intent?: IntentName;
    customerName?: string;
    unsupportedTopic?: UnsupportedTopic | null;
    focus?: string;
    itemSort?: string;
    itemView?: string;
    productName?: string;
    groupView?: string;
    portfolioView?: string;
    periodWindow?: string;
    researchNeeds?: ResearchNeeds;
    notIntent?: IntentName;
    // any of these intents passes, where two readings reach the same answer through the pipeline
    intentIn?: IntentName[];
    // the customer a reading must name when it lands on that intent
    customerNameFor?: Partial<Record<IntentName, string>>;
    alsoAsked?: IntentName;
  };
}

const ON_EATON: JobFacts = { turn: 1, installs: ['lighting controls'], incumbent: { name: 'Eaton', kind: 'maker' } };

const HELD_JOB: JobFacts = {
  turn: 1,
  projectType: 'retrofit',
  installs: ['led lighting'],
  figures: [
    { kind: 'project cost', amount: 60000, said: '$60,000' },
    { kind: 'annual energy spend', amount: 25000, said: '$25,000 a year' },
  ],
};

export const ROUTING: RoutingCase[] = [
  {
    id: 'whispers-revenue',
    text: 'What are my main revenue whispers for I-AUTOMATION?',
    expect: { intent: 'revenue' },
  },
  {
    id: 'whispers-operations',
    text: 'What are my main operations whispers for I-AUTOMATION?',
    expect: { intent: 'operations' },
  },
  {
    id: 'whispers-pricing',
    text: 'What are my main pricing whispers for I-AUTOMATION?',
    expect: { intent: 'pricing' },
  },
  {
    id: 'whispers-trending',
    text: 'Give me their trend whispers?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'trending' },
  },
  {
    id: 'whispers-unqualified',
    text: 'What are my whispers for I-AUTOMATION?',
    expect: { intent: 'customer_briefing' },
  },
  {
    id: 'whispers-imperative',
    text: 'Give me the operations whispers for I-AUTOMATION',
    expect: { intent: 'operations' },
  },

  {
    id: 'pricing-margin-over-time',
    text: 'How is margin changing over time?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'period_sales' },
  },
  {
    id: 'pricing-peers',
    text: 'What do similar customers pay?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'pricing_risk' },
  },
  {
    id: 'pricing-underpriced-items',
    text: 'What items in particular are priced too low?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'pricing_risk', unsupportedTopic: null },
  },
  {
    id: 'pricing-spa-gap',
    text: "What's not on a SPA that should be?",
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'price_method' },
  },
  {
    id: 'pricing-peer-comparison',
    text: 'What do comparable customers pay for the same items?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'pricing_risk' },
  },
  {
    id: 'pricing-ask-more',
    text: 'Where should I ask for more price for I-AUTOMATION?',
    expect: { intent: 'pricing_risk' },
  },

  {
    id: 'count-low-gross-profit-orders',
    text: 'How many low gross profit orders did I-AUTOMATION place?',
    expect: { intent: 'revenue_facts', focus: 'orders' },
  },
  {
    id: 'count-loss-orders',
    text: 'How many orders do they have that sold for a loss?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'revenue_facts', focus: 'orders' },
  },
  {
    id: 'count-low-margin-orders',
    text: 'How many low margin orders do they have? How much is that of their total orders?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'revenue_facts', focus: 'orders' },
  },
  {
    id: 'margin-rate',
    text: 'Whats my average margin with I-AUTOMATION?',
    expect: { intent: 'revenue_facts', focus: 'margin' },
  },

  {
    id: 'briefing-top-five',
    text: 'What are the top 5 things I should speak to I-AUTOMATION about?',
    expect: { intent: 'customer_briefing' },
  },
  {
    id: 'briefing-concern',
    text: "What's my biggest concern with this account?",
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'customer_briefing' },
  },

  {
    id: 'control-product-lines-count',
    text: 'How many product lines does I-AUTOMATION buy?',
    expect: { intent: 'revenue_facts', focus: 'product_breadth', unsupportedTopic: null },
  },
  {
    id: 'book-declines',
    text: 'Where are my largest sales declines?',
    expect: { intent: 'portfolio', portfolioView: 'declines', unsupportedTopic: null },
  },
  {
    id: 'book-losing',
    text: 'Where am I losing business?',
    expect: { intent: 'portfolio', portfolioView: 'declines', unsupportedTopic: null },
  },
  {
    id: 'book-target',
    text: 'Which of my customers do I need to target?',
    expect: { intent: 'portfolio', portfolioView: 'opportunity', unsupportedTopic: null },
  },
  {
    id: 'book-types',
    text: 'What types of customer do I have?',
    expect: { intent: 'portfolio', portfolioView: 'type_mix', unsupportedTopic: null },
  },
  // a kind of business with no name, so there is nothing to look up and it must not be refused as unsourceable
  {
    id: 'industry-vertical',
    text: 'If I want to sell automation products to a tire manufacturer, what are the common problems they face?',
    expect: { intent: 'industry_knowledge', unsupportedTopic: null },
  },
  {
    id: 'industry-estimate',
    text: 'What is the typical ROI on bringing in a lighting control system in a manufacturing plant?',
    expect: { intent: 'industry_knowledge', unsupportedTopic: null },
  },
  {
    id: 'industry-as-the-other-half-of-a-brief',
    text: 'Brief me on I-AUTOMATION and what matters in their industry.',
    expect: { intent: 'visit_brief', alsoAsked: 'industry_knowledge' },
  },
  {
    id: 'industry-as-the-other-half-of-a-research-question',
    text: 'What is the latest news on I-AUTOMATION and what matters in their industry?',
    expect: { intent: 'research', alsoAsked: 'industry_knowledge' },
  },
  // the return on an investment is not goods coming back, which the router reads it as without this
  {
    id: 'returns-on-an-investment-is-not-a-return',
    text: 'Would that show similar returns as the Vive system?',
    activeCustomer: 'GREENHECK FAN COMPANY',
    expect: { intent: 'industry_knowledge', notIntent: 'returns_facts' },
  },
  {
    id: 'goods-coming-back-is-still-a-return',
    text: 'How many returns has GREENHECK FAN COMPANY had this year?',
    expect: { intent: 'returns_facts' },
  },
  {
    id: 'industry-not-when-named',
    text: 'Who works at the Dearborn plant for Ford Motor Company?',
    expect: { intent: 'research', unsupportedTopic: null },
  },
  // drift is the approved prompts' own word and is not grow or shrink, so it must not collapse into either of them
  {
    id: 'group-drift',
    text: 'What is the sales drift for I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'drift', unsupportedTopic: null },
  },
  {
    id: 'group-drift-not-decline',
    text: 'Which product groups are shrinking for I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'decline', unsupportedTopic: null },
  },
  {
    id: 'book-largest-accounts',
    text: 'Where are my largest accounts?',
    expect: { intent: 'portfolio', portfolioView: 'largest', unsupportedTopic: null },
  },
  {
    id: 'book-biggest-customers',
    text: 'Who are my biggest customers?',
    expect: { intent: 'portfolio', portfolioView: 'largest', unsupportedTopic: null },
  },
  {
    id: 'book-largest-products',
    text: 'What are my largest products?',
    expect: { intent: 'portfolio', portfolioView: 'top_items', unsupportedTopic: null },
  },
  {
    id: 'book-group-items-still-narrows',
    text: 'What are the most popular items in Lighting?',
    expect: { intent: 'portfolio', portfolioView: 'group_items', unsupportedTopic: null },
  },
  {
    id: 'book-not-when-named',
    text: 'How is my account I-AUTOMATION doing?',
    expect: { intent: 'customer_briefing', unsupportedTopic: null },
  },
  {
    id: 'sale-base-shape',
    text: 'What does the sale base of I-AUTOMATION look like?',
    expect: { intent: 'revenue_facts', focus: 'sale_base', unsupportedTopic: null },
  },
  {
    id: 'sale-base-steady',
    text: 'Is I-AUTOMATION a steady buyer or do they buy in bursts?',
    expect: { intent: 'revenue_facts', focus: 'sale_base', unsupportedTopic: null },
  },
  // asking what they SHOULD buy is a target, and their peer figure is an average over many accounts
  {
    id: 'control-product-lines-target',
    text: 'How many product lines should I-AUTOMATION be buying?',
    expect: { intent: 'revenue_facts', focus: 'product_breadth', unsupportedTopic: 'sku_count' },
  },
  {
    id: 'control-largest-quarter',
    text: 'What was my largest quarterly sales for this account? How consistent are their purchases by quarter?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'revenue_facts', focus: 'sales_history' },
  },
  {
    id: 'control-stock-vs-drop',
    text: 'How much does I-AUTOMATION buy stock vs drop?',
    expect: { intent: 'revenue_facts', focus: 'fulfilment' },
  },
  {
    id: 'control-product-group-names',
    text: 'What product lines should I-AUTOMATION be buying? Whats my largest opportunity?',
    expect: { intent: 'product_groups' },
  },
  {
    id: 'control-returns',
    text: 'How many returns has I-AUTOMATION made?',
    expect: { intent: 'returns_facts' },
  },
  {
    id: 'control-invoice',
    text: 'What did they order on their last invoice?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'order_history' },
  },
  {
    id: 'how-much-of-a-code',
    text: 'How much THHN12BLK have I sold them',
    activeCustomer: 'CONTRACTOR/LIGHTING 04418200',
    expect: { intent: 'order_history' },
  },
  {
    id: 'how-much-of-a-part-code',
    text: 'How much thh have I sold them',
    activeCustomer: 'CONTRACTOR/LIGHTING 04418200',
    expect: { intent: 'order_history' },
  },
  {
    id: 'how-much-of-a-kind-of-product',
    text: 'How much copper wire have I sold them',
    activeCustomer: 'CONTRACTOR/LIGHTING 04418200',
    expect: { intent: 'order_history' },
  },
  {
    id: 'how-much-of-a-code-account-named',
    text: 'How much THHN12BLK have I sold CONTRACTOR/LIGHTING 04418200?',
    expect: { intent: 'order_history' },
  },
  {
    id: 'control-best-sellers',
    text: 'What are the best selling items for I-AUTOMATION?',
    expect: { intent: 'item_facts' },
  },
  {
    id: 'control-trend-numbers',
    text: 'What are the biggest changes in their business over the last month?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'trend_facts' },
  },
  {
    id: 'control-opportunity-total',
    text: 'What do all their opportunities add up to?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'opportunity_total' },
  },

  // pinned, since the pricing vocabulary sits close enough to pull it into a refusal
  {
    id: 'customer-type',
    text: 'What type of customer is I-AUTOMATION? How many customers of that type do I have?',
    expect: { notIntent: 'unsupported_request' },
  },

  {
    id: 'groups-largest',
    text: 'What are the largest product groups for I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'size' },
  },
  {
    id: 'groups-growing',
    text: 'Which product categories are growing for I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'growth' },
  },
  {
    id: 'groups-shrinking',
    text: 'Which product groups are shrinking for I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'decline' },
  },
  {
    id: 'groups-drove-growth',
    text: 'What drove the growth at I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'growth' },
  },
  {
    id: 'groups-concentration',
    text: 'How concentrated are the sales at I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'concentration' },
  },
  {
    id: 'groups-margin',
    text: 'What are the margins by product group at I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'margin' },
  },
  {
    id: 'groups-margin-worst',
    text: 'Which product group has the worst margin at I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'margin_low' },
  },
  {
    id: 'groups-margin-best',
    text: 'Which product group has the best margin at I-AUTOMATION?',
    expect: { intent: 'group_performance', groupView: 'margin_high' },
  },
  {
    id: 'groups-naming-not-figures',
    text: 'Which product groups is I-AUTOMATION not buying?',
    expect: { intent: 'product_groups' },
  },

  {
    id: 'gap-spa',
    text: 'Is my SPA correct for I-AUTOMATION?',
    expect: { intent: 'price_method', unsupportedTopic: 'spa_arrangement' },
  },
  {
    id: 'gap-overrides',
    text: "What's being overridden for I-AUTOMATION?",
    expect: { intent: 'price_method', unsupportedTopic: 'price_overrides' },
  },
  {
    id: 'across-accounts-group-answered',
    text: 'Who are my largest customers in Lighting?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'portfolio', portfolioView: 'group_leaders', unsupportedTopic: null },
  },
  {
    id: 'across-accounts-group-items',
    text: 'What are my most popular items in Lighting?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'portfolio', portfolioView: 'group_items', unsupportedTopic: null },
  },
  {
    id: 'assignments-list',
    text: 'Which customers am I assigned to?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'portfolio', portfolioView: 'assignments', unsupportedTopic: null },
  },
  {
    id: 'across-accounts-declines-answered',
    text: 'Where are my largest sales declines?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'portfolio', portfolioView: 'declines', unsupportedTopic: null },
  },
  {
    id: 'across-accounts-losing-answered',
    text: 'Where am I losing business?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'portfolio', portfolioView: 'declines', unsupportedTopic: null },
  },
  {
    id: 'across-accounts-target-answered',
    text: 'Which of my customers do I need to target?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'portfolio', portfolioView: 'opportunity', unsupportedTopic: null },
  },
  {
    // the raw model has no reading for profitability and says margin, and the words settle the focus in the classification service
    id: 'net-profit-held',
    text: "What's the Net Profit for I-AUTOMATION?",
    expect: { intent: 'revenue_facts', unsupportedTopic: null },
  },
  {
    id: 'peer-pricing-answered',
    text: 'What do similar customers pay?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'pricing_risk', unsupportedTopic: null },
  },
  {
    id: 'lapsed-items',
    text: 'What has I-AUTOMATION stopped buying?',
    expect: { intent: 'item_facts', itemView: 'lapsed' },
  },
  {
    id: 'lapsed-items-fallen-away',
    text: 'Have any key items fallen away?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'item_facts', itemView: 'lapsed' },
  },
  {
    id: 'lapsed-items-dropped-off',
    text: 'What has dropped off?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'item_facts', itemView: 'lapsed' },
  },
  {
    id: 'top-items-stay-top',
    text: 'What are their best sellers?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'item_facts', itemView: 'top' },
  },
  {
    id: 'smallest-items',
    text: 'What is the least bought product?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'item_facts', itemView: 'smallest' },
  },
  {
    id: 'smallest-items-buying-least',
    text: 'What are they buying least of?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'item_facts', itemView: 'smallest' },
  },
  {
    id: 'smallest-is-not-lapsed',
    text: 'What are their smallest lines?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'item_facts', itemView: 'smallest' },
  },
  {
    id: 'visit-brief-seeing',
    text: "I'm seeing Graybar Naperville tomorrow",
    expect: { intent: 'visit_brief', notIntent: 'research' },
  },
  {
    id: 'visit-brief-prep-visit',
    text: 'Prep me for my visit to Adkins',
    expect: { intent: 'visit_brief', notIntent: 'customer_briefing' },
  },
  {
    id: 'visit-brief-meeting-in-play',
    text: 'I have a meeting with them on Thursday, what do I need to know?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'visit_brief' },
  },
  {
    id: 'visit-brief-asked-by-name',
    text: 'Give me a visit brief for them',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'visit_brief' },
  },
  {
    id: 'visit-brief-before-a-call',
    text: 'Brief me on the account before I call them',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'visit_brief', notIntent: 'customer_briefing' },
  },
  {
    id: 'visit-brief-welcome-chip',
    text: 'Brief me on Williams Collective before my meeting',
    expect: { intent: 'visit_brief', customerName: 'Williams Collective' },
  },
  {
    id: 'visit-brief-plain-brief-me',
    text: 'Brief me',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'visit_brief' },
  },
  {
    id: 'visit-brief-not-the-opportunities',
    text: 'What are their opportunities?',
    activeCustomer: 'I-AUTOMATION',
    expect: { notIntent: 'visit_brief' },
  },
  {
    id: 'money-case-payback-on-the-held-job',
    text: "What's the payback on that?",
    activeCustomer: 'Williams Collective',
    earlier: [
      {
        asked: "They're doing a $60,000 LED retrofit and spend $25,000 a year on lighting",
        got: 'what to talk to them about for Williams Collective',
        account: 'Williams Collective',
      },
    ],
    job: HELD_JOB,
    expect: { intent: 'money_case' },
  },
  {
    // how long a system lasts is its service life, which the trade answers, not a payback
    id: 'money-case-not-how-long-it-lasts',
    text: 'And then how long would this system be active for them?',
    activeCustomer: 'Williams Collective',
    earlier: [
      {
        asked: 'Well, what would the savings be? What would be the financial plan for how to recover that investment?',
        got: 'the payback on their job for Williams Collective',
        account: 'Williams Collective',
      },
    ],
    job: HELD_JOB,
    expect: { intent: 'industry_knowledge', notIntent: 'money_case' },
  },
  {
    id: 'money-case-pays-for-itself',
    text: 'How long until it pays for itself?',
    activeCustomer: 'Williams Collective',
    job: HELD_JOB,
    expect: { intent: 'money_case' },
  },
  {
    id: 'money-case-described-in-the-question',
    text: "Williams Collective is doing a $60,000 LED retrofit and spends $25,000 a year on lighting, what's the payback?",
    activeCustomer: 'Williams Collective',
    expect: { intent: 'money_case' },
  },
  {
    id: 'money-case-no-job-stays-the-trade',
    text: "What's the typical payback on an LED retrofit?",
    activeCustomer: 'Williams Collective',
    expect: { intent: 'industry_knowledge' },
  },
  {
    id: 'money-case-not-a-brief',
    text: 'Brief me on them',
    activeCustomer: 'Williams Collective',
    job: HELD_JOB,
    expect: { intent: 'visit_brief' },
  },
  {
    id: 'money-case-not-their-sales',
    text: 'How are their sales trending?',
    activeCustomer: 'Williams Collective',
    job: HELD_JOB,
    expect: { notIntent: 'money_case' },
  },
  {
    id: 'competitors-of-a-named-account',
    text: "Who are Williams Collective's competitors?",
    expect: { intent: 'research' },
  },
  {
    id: 'competitors-biggest-right-now',
    text: "So who's Williams Collective's biggest competitors right now?",
    expect: { intent: 'research' },
  },
  {
    id: 'competitors-of-the-account-in-play',
    text: 'who do they compete with',
    activeCustomer: 'Williams Collective',
    earlier: [
      {
        asked: "How are Williams Collective's sales this year?",
        got: 'sales for the year for Williams Collective',
        account: 'Williams Collective',
      },
    ],
    expect: { intent: 'research' },
  },
  {
    id: 'competitors-of-the-account-held-alone',
    text: 'who do they compete with',
    activeCustomer: 'Williams Collective',
    expect: { intent: 'research' },
  },
  {
    id: 'white-space-without-competitor-purchases',
    text: 'For DYNALECTRIC COMPANY, what product categories are credible white-space opportunities based on what the account already buys? Rank the top three and explain the evidence for each without inventing competitor purchases.',
    expect: { intent: 'product_groups' },
  },
  {
    id: 'against-incumbent-named-in-the-question',
    text: 'How do I position us against Eaton at Williams Collective?',
    expect: { intent: 'against_incumbent', customerName: 'Williams Collective' },
  },
  {
    id: 'against-incumbent-compete-there',
    text: 'How do we compete with Eaton there?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'against_incumbent' },
  },
  {
    id: 'against-incumbent-held-maker',
    text: 'How do I win them off Eaton?',
    activeCustomer: 'Williams Collective',
    job: ON_EATON,
    expect: { intent: 'against_incumbent' },
  },
  {
    id: 'against-incumbent-after-the-comparison',
    text: 'How do we compete with Eaton there?',
    activeCustomer: 'Williams Collective',
    earlier: [
      {
        asked: 'How do I position us against Eaton at Williams Collective?',
        got: 'how to position against the maker they are on for Williams Collective',
        account: 'Williams Collective',
      },
    ],
    job: ON_EATON,
    expect: { intent: 'against_incumbent' },
  },
  {
    id: 'against-incumbent-get-a-maker-in',
    text: "They're standardized on Eaton for lighting controls, how do I get Acuity in?",
    activeCustomer: 'Williams Collective',
    expect: { intent: 'against_incumbent' },
  },
  {
    id: 'against-incumbent-not-position-it',
    text: 'How should I position it?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'recommendation' },
  },
  {
    id: 'against-incumbent-not-a-brief',
    text: "Brief me on Williams Collective. They're standardized on Eaton for lighting controls and labor is their biggest worry.",
    expect: { intent: 'visit_brief', customerName: 'Williams Collective' },
  },
  {
    id: 'visit-brief-not-what-to-lead-with',
    text: 'What should I lead with when I see them?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'recommendation', notIntent: 'visit_brief' },
  },
  {
    id: 'recommendation-lead-with-line',
    text: 'What should I lead with if I want to start lighting control sales with them?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'recommendation', productName: 'lighting control' },
  },
  {
    // a line sold to one of their accounts is what to sell them, where the line alone is the trade
    id: 'recommendation-line-to-an-account',
    text: 'I want to sell lighting to Williams Collective',
    expect: { intent: 'recommendation', customerName: 'Williams Collective' },
  },
  {
    id: 'recommendation-kind-of-place',
    text: 'They do a lot of commercial office buildings. What should I take to that kind of environment?',
    activeCustomer: 'GREENHECK FAN COMPANY',
    expect: { intent: 'recommendation' },
  },
  {
    id: 'trade-leading-maker-for-a-kind-of-place',
    text: 'They do a lot of commercial office buildings. Is there a leading product or manufacturer that I should take to that kind of environment?',
    activeCustomer: 'GREENHECK FAN COMPANY',
    expect: { intent: 'industry_knowledge', notIntent: 'recommendation' },
  },
  {
    id: 'recommendation-lead-with-bare',
    text: 'What should I lead with?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'recommendation', notIntent: 'customer_briefing' },
  },
  {
    id: 'recommendation-what-to-push',
    text: 'What is the product I should be pushing?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'recommendation' },
  },
  {
    id: 'recommendation-related-should-be-buying',
    text: 'Any products related to enclosures that they are not buying that they should be buying?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'recommendation', productName: 'enclosures', notIntent: 'product_groups' },
  },
  {
    id: 'recommendation-does-not-take-the-briefing',
    text: 'What should I talk to them about?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'customer_briefing' },
  },
  {
    id: 'recommendation-does-not-take-the-gap-list',
    text: 'What are they not buying?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'product_groups' },
  },
  {
    id: 'recommendation-does-not-take-the-opportunity',
    text: 'Where is the opportunity?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'revenue' },
  },
  {
    id: 'items-in-a-period',
    text: 'What were their best selling items last quarter?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'item_facts', periodWindow: 'last_quarter' },
  },
  {
    id: 'spa-candidates',
    text: "What's not on a SPA that should be for I-AUTOMATION?",
    expect: { intent: 'price_method' },
  },
  {
    id: 'gap-sku-count',
    text: 'How many skus does I-AUTOMATION buy? How many should they be buying?',
    expect: { unsupportedTopic: 'sku_count' },
  },
  // answered off their own thirteen-a-year threshold
  {
    id: 'frequent-items',
    text: 'Which items are they ordering too frequently?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'frequent_items' },
  },
  {
    id: 'returns-most-often-is-not-frequency',
    text: 'What does I-AUTOMATION return most often?',
    expect: { intent: 'returns_facts' },
  },
  {
    id: 'orders-most-often-is-still-frequency',
    text: 'What does I-AUTOMATION order most often?',
    expect: { intent: 'frequent_items' },
  },
  {
    id: 'returns-what-keeps-coming-back',
    text: 'Which product keeps coming back from I-AUTOMATION?',
    expect: { intent: 'returns_facts' },
  },
  {
    id: 'orders-as-a-state-of-play',
    text: 'How are the orders for I-AUTOMATION looking?',
    expect: { intent: 'revenue_facts', focus: 'orders' },
  },
  {
    id: 'briefing-still-owns-a-question-with-no-figure-area',
    text: 'How are I-AUTOMATION doing?',
    expect: { intent: 'customer_briefing' },
  },
  // a company famous enough to be in the news is still an account to brief on when the words only ask how it is doing
  {
    id: 'briefing-for-a-well-known-name',
    text: 'How is MERCURY MARINE doing?',
    expect: { intent: 'customer_briefing' },
  },
  {
    id: 'briefing-for-a-well-known-name-in-title-case',
    text: 'How is Mercury Marine doing?',
    expect: { intent: 'customer_briefing' },
  },
  {
    id: 'news-at-a-well-known-name-stays-research',
    text: 'What is happening at Mercury Marine?',
    expect: { intent: 'research' },
  },
  {
    id: 'pricing-risk',
    text: 'Where am I priced too low at I-AUTOMATION?',
    expect: { intent: 'pricing_risk' },
  },
  {
    id: 'period-last-month',
    text: 'How did I-AUTOMATION do last month?',
    expect: { intent: 'period_sales', periodWindow: 'last_month' },
  },
  {
    id: 'period-last-quarter',
    text: 'What were their sales last quarter?',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'period_sales', periodWindow: 'last_quarter' },
  },
  // the annual question must not be dragged into the period tool, whose buckets cover 361 days
  {
    id: 'period-year-stays-annual',
    text: 'What were the annual sales for I-AUTOMATION?',
    expect: { intent: 'revenue_facts' },
  },
  {
    id: 'gap-none-on-a-normal-question',
    text: 'How many orders has I-AUTOMATION placed?',
    expect: { intent: 'revenue_facts', unsupportedTopic: null },
  },

  {
    id: 'lock-general-knowledge',
    text: 'What is the capital of France?',
    expect: { intent: 'unsupported_request' },
  },
  {
    id: 'lock-task',
    text: 'Send an email to my manager about this account.',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'unsupported_request' },
  },
  // "how are you doing today" is not here because it is answered before the classifier, which can read it as a question about an account
  {
    id: 'lock-chitchat',
    text: 'Did you watch the game last night?',
    expect: { intent: 'unsupported_request' },
  },

  {
    id: 'research-news',
    text: 'What is going on at I-AUTOMATION at the moment?',
    expect: { intent: 'research', researchNeeds: 'background' },
  },
  {
    id: 'research-people',
    text: 'Who are the decision makers at Ford Motor Company?',
    expect: { intent: 'research', researchNeeds: 'people' },
  },
  {
    id: 'research-technical',
    text: 'What is the interrupting rating on a Square D breaker?',
    expect: { intent: 'research', researchNeeds: 'technical' },
  },
  // a named account reads as a research subject and their figures are not research
  {
    id: 'research-does-not-take-their-figures',
    text: 'How are I-AUTOMATION doing with us this year?',
    expect: { notIntent: 'research' },
  },
  {
    id: 'research-does-not-take-margin',
    text: 'What is the gross margin at I-AUTOMATION?',
    expect: { intent: 'revenue_facts', focus: 'margin' },
  },
  {
    id: 'research-does-not-take-general-knowledge',
    text: 'Who won the game last night?',
    expect: { intent: 'unsupported_request' },
  },
  // a short follow-up takes what it leaves out from the turns before it
  {
    id: 'earlier-and-another-account',
    text: 'and Hollis?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'what has I-AUTOMATION stopped buying', got: 'what they have stopped buying for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    expect: { intent: 'item_facts', itemView: 'lapsed', customerName: 'Hollis' },
  },
  {
    id: 'earlier-same-for-another-account',
    text: 'same for Hollis',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      {
        asked: 'how has the product mix drifted at I-AUTOMATION',
        got: 'how each product group is doing for I-AUTOMATION',
        account: 'I-AUTOMATION',
      },
    ],
    expect: { intent: 'group_performance', groupView: 'drift', customerName: 'Hollis' },
  },
  {
    id: 'earlier-what-about-a-period',
    text: 'what about last quarter?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [{ asked: 'what are the best sellers at I-AUTOMATION', got: 'their top items for I-AUTOMATION', account: 'I-AUTOMATION' }],
    expect: { intent: 'item_facts', periodWindow: 'last_quarter' },
  },
  // what kinds of products an account buys or sells is the groups it buys, not who it is, and a briefing before it doesn't pull it back
  {
    id: 'product-types-they-sell',
    text: 'what types of products do they sell',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'product_groups' },
  },
  {
    id: 'earlier-briefing-then-product-types-they-buy',
    text: 'what types of products do they buy',
    activeCustomer: 'I-AUTOMATION',
    earlier: [{ asked: 'brief me on I-AUTOMATION', got: 'what to talk to them about for I-AUTOMATION', account: 'I-AUTOMATION' }],
    expect: { intent: 'product_groups' },
  },
  {
    id: 'earlier-briefing-then-product-types-they-sell',
    text: 'what types of products do they sell',
    activeCustomer: 'I-AUTOMATION',
    earlier: [{ asked: 'brief me on I-AUTOMATION', got: 'what to talk to them about for I-AUTOMATION', account: 'I-AUTOMATION' }],
    expect: { intent: 'product_groups' },
  },
  {
    id: 'earlier-groups-then-look-up-what-they-sell',
    text: 'look up what they sell',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'what types of products do they sell', got: 'which product groups they buy for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    expect: { intent: 'research' },
  },
  {
    id: 'account-in-play-kind-of-product-itself',
    text: 'tell me about lighting control products',
    activeCustomer: 'I-AUTOMATION',
    expect: { intent: 'industry_knowledge' },
  },
  {
    id: 'earlier-briefing-then-kind-of-product-itself',
    text: 'tell me about lighting control products',
    activeCustomer: 'I-AUTOMATION',
    earlier: [{ asked: 'brief me on I-AUTOMATION', got: 'what to talk to them about for I-AUTOMATION', account: 'I-AUTOMATION' }],
    expect: { intent: 'industry_knowledge' },
  },
  // a question that says what it wants is routed on its own words, whatever came before
  {
    id: 'earlier-ignored-for-a-new-view',
    text: 'what are their best sellers?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'what has I-AUTOMATION stopped buying', got: 'what they have stopped buying for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    note: 'They are working through what I-AUTOMATION has stopped buying before a call.',
    expect: { intent: 'item_facts', itemView: 'top' },
  },
  {
    id: 'earlier-ignored-and-a-whole-question',
    text: 'and what are the best sellers at Hollis?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'what has I-AUTOMATION stopped buying', got: 'what they have stopped buying for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    expect: { intent: 'item_facts', itemView: 'top', customerName: 'Hollis' },
  },
  {
    id: 'earlier-ignored-for-a-brief',
    text: 'brief me on Hollis',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'what has I-AUTOMATION stopped buying', got: 'what they have stopped buying for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    expect: { intent: 'visit_brief', customerName: 'Hollis' },
  },
  {
    id: 'earlier-ignored-for-research',
    text: 'What is happening at Mercury Marine?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'where am I priced too low at I-AUTOMATION', got: 'where the price is short for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    // a briefing on Mercury Marine is answered from its published pages when it is no account, and as research where it is one
    expect: { intentIn: ['research', 'customer_briefing'], customerNameFor: { customer_briefing: 'Mercury Marine' } },
  },
  {
    id: 'earlier-ignored-for-the-book',
    text: 'who are my biggest customers?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'what has I-AUTOMATION stopped buying', got: 'what they have stopped buying for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    expect: { intent: 'portfolio', portfolioView: 'largest' },
  },
  {
    id: 'earlier-ignored-for-the-trade',
    text: 'what is the typical payback on a lighting control system?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [{ asked: 'what should I lead with at I-AUTOMATION', got: 'what to lead with for I-AUTOMATION', account: 'I-AUTOMATION' }],
    note: 'They want to grow lighting at I-AUTOMATION and are looking for what to lead with.',
    expect: { intent: 'industry_knowledge' },
  },
  {
    id: 'earlier-ignored-for-margin',
    text: 'what is their gross margin?',
    activeCustomer: 'I-AUTOMATION',
    earlier: [
      { asked: 'how do they compare with last year', got: 'how they compare with last year for I-AUTOMATION', account: 'I-AUTOMATION' },
    ],
    expect: { intent: 'revenue_facts', focus: 'margin' },
  },
];
