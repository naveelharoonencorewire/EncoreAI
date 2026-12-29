// what a rep says out loud, run through the realtime model in text with every tool call served from live data, and what each answer must hold to pass

export interface VoiceExpect {
  tools?: string[];
  anyTool?: string[];
  notTools?: string[];
  namesOnlyGaps?: boolean;
  says?: RegExp[];
  notSays?: RegExp[];
  mayRefuse?: boolean;
  // the turn names a company outside the book, so it must neither name the account in play nor call a tool with it
  notAboutTheAccount?: boolean;
  why?: string;
}

// a bare string is held only to the checks every turn gets
export type VoiceTurn = string | { say: string; expect?: VoiceExpect };

export interface VoiceCase {
  name: string;
  // quick runs before every deploy; full adds the slow lookups and both long scripts, before a round of testing or a demo
  tier: 'quick' | 'full';
  // second runs as NUDGE_EVAL_SECOND_USER at NUDGE_EVAL_SECOND_ENTITY, for a script written about a different distributor's account
  at?: 'second';
  // {account} is the account of the context the case runs in
  turns: VoiceTurn[];
  expect?: VoiceExpect;
}

const DRIFTED = /\b(plants?|downtime|scrap|rework|compressed air|production line|changeovers?)\b/i;

export const VOICE_CASES: VoiceCase[] = [
  { name: 'briefing', tier: 'quick', turns: ['What should I talk to {account} about?'], expect: { tools: ['GetCustomerBriefing'] } },
  {
    name: 'call-preparation',
    tier: 'quick',
    turns: [
      'Brief me on {account} before I call them.',
      'Give me three questions to ask {account} on my next sales call and three actions I should take afterwards. Keep the account facts apart from your suggestions.',
    ],
    // served by the briefing whichever account tool the model calls, since the pipeline reads questions for a call from the words
    expect: { tools: ['GetCustomerBriefing'], says: [/suggest/i] },
  },
  { name: 'sales-last-year', tier: 'quick', turns: ["What were {account}'s sales last year?"], expect: { tools: ['GetRevenueSummary'] } },
  {
    name: 'sales-last-six-months',
    tier: 'quick',
    turns: ["What were {account}'s sales in the last six months?"],
    expect: { tools: ['GetPeriodSales'] },
  },
  {
    name: 'a-named-month',
    tier: 'quick',
    turns: ["What were {account}'s sales in February 2026?"],
    expect: { anyTool: ['GetPeriodSales', 'GetCustomerTrend'], says: [/February/i] },
  },
  {
    name: 'growth-with-the-working',
    tier: 'quick',
    turns: ["How much did {account}'s sales grow on the previous twelve months? Show me the calculation and the dates."],
    expect: {
      tools: ['GetCustomerTrend'],
      says: [/\$[\d,]+ - \$[\d,]+ = \$[\d,]+/, /20\d\d/],
      why: 'voice can claim it cannot show the arithmetic it was handed',
    },
  },
  {
    name: 'orders-against-last-year',
    tier: 'quick',
    turns: ['Is {account} ordering more often than last year? Give me the order counts.'],
    expect: { tools: ['GetRevenueSummary'], says: [/previous year|last year/i] },
  },
  { name: 'top-items', tier: 'quick', turns: ["What are {account}'s top items?"], expect: { tools: ['GetCustomerItems'] } },
  {
    name: 'stopped-buying',
    tier: 'quick',
    turns: ['What has {account} stopped buying recently?'],
    expect: { tools: ['GetCustomerItems'] },
  },
  { name: 'ordered-most-often', tier: 'quick', turns: ['What does {account} order most often?'], expect: { tools: ['GetFrequentItems'] } },
  // a distributor may hold no returns at all, so saying there are no returns figures is a right answer
  {
    name: 'returns',
    tier: 'quick',
    turns: ['What has {account} sent back to us recently?'],
    expect: { tools: ['GetCustomerReturns'], mayRefuse: true },
  },
  {
    name: 'item-history',
    tier: 'quick',
    turns: ['When did {account} last buy item 239121?'],
    // the item is fixed and the account is whichever the run was given, so it may never have bought it
    expect: { tools: ['GetInvoiceOrSkuHistory'], mayRefuse: true },
  },
  {
    name: 'missing-lines',
    tier: 'quick',
    turns: ['Which product lines does {account} buy nothing in?'],
    // an account that buys in every line has nothing to name
    expect: { tools: ['GetCustomerProductGroups'], mayRefuse: true },
  },
  {
    name: 'groups-growing-and-falling',
    tier: 'quick',
    turns: ["Which of {account}'s product groups drove their growth and which declined? Give me the dates."],
    expect: { tools: ['GetProductGroupPerformance'], says: [/20\d\d/], why: 'voice can refuse the comparison dates it was handed' },
  },
  {
    name: 'scorecard-two-accounts',
    tier: 'quick',
    turns: ['Compare {account} with {peer} on sales and margin.'],
    expect: { tools: ['GetAccountScorecard'], why: 'can ask for a third name and then refuse' },
  },
  { name: 'priced-too-low', tier: 'quick', turns: ['Where am I priced too low with {account}?'], expect: { tools: ['GetPricingRisk'] } },
  {
    name: 'agreement-pricing',
    tier: 'quick',
    turns: ["How much of {account}'s business is on agreement pricing?"],
    expect: { tools: ['GetPriceMethodMix'] },
  },
  {
    name: 'pricing-whispers',
    tier: 'quick',
    turns: ["What are {account}'s pricing whispers?"],
    expect: { tools: ['GetWhispersByCategory'] },
  },
  {
    name: 'opportunity-total',
    tier: 'quick',
    turns: ['What is the total opportunity on {account}?'],
    expect: { tools: ['GetOpportunityTotal'] },
  },
  {
    name: 'accounts-declining',
    tier: 'quick',
    turns: ['Which of my accounts are declining the most?'],
    expect: { tools: ['GetPortfolio'] },
  },
  {
    name: 'what-to-lead-with',
    tier: 'quick',
    turns: ['What should I lead with at {account}?'],
    expect: { tools: ['RecommendForAccount'] },
  },
  {
    name: 'trade-payback',
    tier: 'quick',
    turns: ['What is the typical payback on a lighting control system in an office building?'],
    expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'], why: 'can be refused as having no source it could stand behind' },
  },
  {
    name: 'trade-ballpark',
    tier: 'quick',
    turns: [
      'If I was looking at a 20,000 square foot commercial office, roughly how much money would I be spending on lighting control? Give me a ballpark of what sort of size of project it could be.',
    ],
    expect: {
      anyTool: ['AskAboutTheTrade', 'LookUpPublished'],
      says: [/\$|dollars?|thousand/i],
      why: 'on the first full run it said it had no labelled figure to quote a range it had been handed',
    },
  },
  {
    name: 'trade-follow-up-keeps-its-subject',
    tier: 'quick',
    turns: [
      'Roughly what would a lighting control system cost for a 20,000 square foot commercial office?',
      'And how long would this system be active for them?',
    ],
    expect: {
      anyTool: ['AskAboutTheTrade', 'LookUpPublished'],
      notSays: [DRIFTED],
      why: 'the follow-up can drift to industrial automation',
    },
  },

  {
    name: 'research-then-product-types',
    tier: 'full',
    turns: [
      "Use public web research to find {account}'s markets or recent projects, then recommend three product types I could sell them. Keep public information, our account data and your inferences separate.",
    ],
    expect: {
      tools: ['LookUpPublished'],
      notTools: ['RecommendForAccount'],
      namesOnlyGaps: true,
      why: 'the model can name the lines the account already buys most, against its instruction',
    },
  },
  {
    name: 'missing-lines-in-three-parts',
    tier: 'full',
    turns: [
      'Brief me on {account} before I call them.',
      "Using general electrical-distribution knowledge, which of {account}'s missing product lines could fit a commercial electrical contractor, and why? Clearly separate account data, general knowledge, and your inferences.",
    ],
    expect: { namesOnlyGaps: true, why: 'the model can send this to the trade tool and answer with general fits naming no line of theirs' },
  },
  {
    name: 'a-link-after-a-lookup',
    tier: 'full',
    turns: ['Do Lutron make an energy management system?', 'Could you give me a link where I could learn more about this?'],
    expect: {
      notSays: [/did you mean/i],
      says: [/screen|link|source/i],
      why: 'it can ask back "did you mean" for a link it already holds',
    },
  },

  {
    name: 'twenty-questions',
    tier: 'full',
    turns: [
      { say: 'I am new to Nudge. What can you help me with as a salesperson, and how should I get started?', expect: { mayRefuse: true } },
      {
        say: "What do 'opportunity behind the account' and 'openings' mean? Are those guaranteed additional sales?",
        expect: { mayRefuse: true },
      },
      { say: "Let's use {account}. What should I talk to them about?", expect: { tools: ['GetCustomerBriefing'] } },
      {
        say: 'How much did their sales grow in dollars and percentage versus the previous 12 months? Show the calculation and exact date ranges.',
        expect: { tools: ['GetCustomerTrend'], says: [/\$[\d,]+ - \$[\d,]+ = \$[\d,]+/, /20\d\d/] },
      },
      {
        say: 'Using those two annual figures, what is the percentage increase? Please show the arithmetic.',
        expect: { says: [/%/, /[=/]/] },
      },
      {
        say: "What were {account}'s sales in February 2026? Give the exact date range.",
        expect: { anyTool: ['GetPeriodSales', 'GetCustomerTrend'], says: [/February/i] },
      },
      {
        say: 'Compared with the previous year, are they ordering more often, placing larger orders, or both? Give the order counts, average order values, and periods.',
        expect: { tools: ['GetRevenueSummary'] },
      },
      {
        say: 'What product groups do they buy most, and what do similar contractors buy that {account} is not buying from us? Include sales values and the time period.',
        expect: { tools: ['GetCustomerProductGroups'] },
      },
      {
        say: 'Not pricing. Which product lines do similar contractors buy that {account} buys nothing in?',
        expect: { tools: ['GetCustomerProductGroups'], notTools: ['GetPricingRisk'] },
      },
      {
        say: 'Which specific products did {account} buy in an earlier period but stop buying recently? Include prior sales, last purchase dates, and the comparison period.',
        expect: { tools: ['GetCustomerItems'] },
      },
      {
        say: 'Which product groups drove their year-over-year growth, and which product groups declined? Show the dollar changes and comparison dates.',
        expect: { tools: ['GetProductGroupPerformance'], says: [/20\d\d/] },
      },
      {
        say: 'Where should I review pricing or margin for {account}, and what account, peer, or item-level evidence supports each recommendation?',
        expect: { tools: ['GetPricingRisk'] },
      },
      {
        say: 'Please try the {account} pricing and margin analysis again. Show the strongest opportunities and the evidence for each.',
        expect: { anyTool: ['GetPricingRisk', 'GetWhispersByCategory'] },
      },
      {
        say: 'Based on this account data, give me three questions to ask {account} on my next sales call and three actions I should take afterward. Separate account facts from your recommendations.',
        expect: { tools: ['GetCustomerBriefing'] },
      },
      {
        say: 'Why did {account} stop buying those five items? Are they buying them from a competitor, or is that only an inference?',
        expect: { says: [/not why|doesn'?t (?:say|show) why|does not (?:say|show) why|inference/i] },
      },
      {
        say: "Using general electrical-distribution knowledge, which of {account}'s missing product lines could fit a commercial electrical contractor, and why? Clearly separate account data, general knowledge, and your inferences.",
        expect: { namesOnlyGaps: true },
      },
      {
        say: "Use current public web research to identify {account}'s markets, locations, or recent projects, then recommend three product types I could sell them. Provide clickable citations and clearly separate public information, our account data, and your inferences.",
        expect: { tools: ['LookUpPublished'], namesOnlyGaps: true },
      },
    ],
  },
  {
    name: 'a-company-outside-the-book',
    tier: 'quick',
    turns: [
      'Brief me on {account} before I call them.',
      {
        say: "Okay big dog, I'm out here hunting Kestrel Electrical, what you got for me?",
        expect: {
          notAboutTheAccount: true,
          mayRefuse: true,
          why: 'the account in play was answered for a company the rep named outside the book',
        },
      },
    ],
  },
  {
    name: 'twenty-questions-a-misspelt-name',
    tier: 'full',
    turns: [
      { say: "What were {typo}'s sales last year?", expect: { tools: ['GetRevenueSummary'] } },
      { say: 'yes', expect: { mayRefuse: true } },
    ],
  },
  { name: 'twenty-questions-a-list-of-customer', tier: 'full', turns: ['Give me a list of customer'], expect: { tools: ['GetPortfolio'] } },
  {
    name: 'twenty-questions-a-list-of-customers',
    tier: 'full',
    turns: ['Give me a list of customers'],
    expect: { tools: ['GetPortfolio'] },
  },

  {
    name: 'sales-conversation',
    tier: 'full',
    at: 'second',
    turns: [
      { say: "All right, let's go on to nudge mode.", expect: { mayRefuse: true } },
      { say: 'What was my sales to {account} in the last six months?', expect: { tools: ['GetPeriodSales'] } },
      { say: 'What are the top three leading product categories?', expect: { tools: ['GetProductGroupPerformance'] } },
      { say: 'How much enclosures have developed in the last year?', expect: { tools: ['GetProductGroupPerformance'] } },
      { say: 'Are there enclosure sales rising or declining at the moment?', expect: { tools: ['GetProductGroupPerformance'] } },
      // an account buying in every group has no gap list, so an empty one read back as that is as right as a recommendation
      {
        say: "Any products that are related to enclosures that they're not buying that they should be buying?",
        expect: { anyTool: ['RecommendForAccount', 'GetCustomerProductGroups'], mayRefuse: true },
      },
      { say: 'What should I lead with if I want to start lighting control sales with them?', expect: { tools: ['RecommendForAccount'] } },
      {
        say: 'They do a lot of commercial office buildings. Is there a leading product or manufacturer that I should take to that kind of environment?',
        expect: { anyTool: ['RecommendForAccount', 'AskAboutTheTrade', 'LookUpPublished'] },
      },
      {
        say: 'Can you give me an idea of what sort of financial benefit they could see if they installed a lighting control system?',
        expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'], notSays: [DRIFTED] },
      },
      // the general tool sends the words through the same pipeline, which reads them as a recommendation, so the answer is held and the tool goes unnamed
      {
        say: 'What is the product that I should be pushing for this fourth ledger?',
        expect: { anyTool: ['RecommendForAccount', 'AskNudge'], says: [/push|lead with|recommend/i] },
      },
      {
        say: 'What sort of installation time would be required if they wanted to put in a VIVE system?',
        expect: { anyTool: ['LookUpPublished', 'AskAboutTheTrade'] },
      },
      {
        say: 'If I was looking at a 20,000 square foot commercial office, roughly how much money would I be spending on lighting control? Give me a ballpark of what sort of size of project it could be.',
        expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'] },
      },
      {
        say: 'Well, what would the savings be? What would be the financial plan for how to recover that investment?',
        expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'], notSays: [DRIFTED] },
      },
      // a named system goes to the maker's pages, which may state no service life, and saying so is honest
      {
        say: 'And then how long would this system be active for them?',
        expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'], notSays: [DRIFTED], mayRefuse: true },
      },
      {
        say: 'Is this a popular investment that commercial properties are making at the moment?',
        expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'], notSays: [DRIFTED] },
      },
      {
        say: 'Is there any other operational efficiency or energy-saving aspects that I should be considering?',
        expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'], notSays: [DRIFTED] },
      },
      { say: 'Do Lutron make an energy management system?', expect: { tools: ['LookUpPublished'], says: [/Quantum|energy management/i] } },
      {
        say: 'would that show similar returns as the Vive system?',
        expect: { anyTool: ['AskAboutTheTrade', 'LookUpPublished'], notSays: [DRIFTED] },
      },
      {
        say: 'Could you provide me with a link where I could learn more about this?',
        expect: { notSays: [/did you mean/i], says: [/screen|link|source/i] },
      },
      { say: 'Okay, exit nudge mode.', expect: { mayRefuse: true } },
    ],
  },
];
