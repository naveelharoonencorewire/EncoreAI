import type { AnswerBasis, AnswerFraming, ItemView, WhisperCategory } from '@nudge/shared';

// derived in code with no model writing it, so it cannot invent, and so no figure ever appears in framing text

export const ANSWER_TOPICS = [
  'sales_headline',
  'order_pattern',
  'margin',
  'product_breadth',
  'sale_base',
  'fulfilment',
  'book_declines',
  'book_opportunity',
  'book_type_mix',
  'book_group_leaders',
  'book_group_items',
  'book_assignments',
  'group_drift',
  'book_largest',
  'book_largest_gp',
  'book_smallest',
  'book_top_items',
  'book_stopped',
  'book_returns',
  'book_margin_down',
  'book_group_gap',
  'book_orders_up_sales_down',
  'book_one_order',
  'book_group_stopped',
  'book_call_first',
  'book_open_quotes',
  'book_sales_between',
  'book_growth',
  'book_group_opportunity',
  'book_week_plan',
  'trend',
  'returns',
  'opportunity_total',
  'product_group_gaps',
  'product_groups',
  'group_size',
  'group_growth',
  'group_decline',
  'group_concentration',
  'group_margin',
  'group_margin_low',
  'group_margin_change',
  'price_method',
  'period_sales',
  'pricing_risk',
  'frequent_items',
  'top_items',
  'lapsed_items',
  'smallest_items',
  'recommendation',
  'item_history',
] as const;

export type AnswerTopic = (typeof ANSWER_TOPICS)[number];

export const ITEM_VIEW_TOPIC: Record<ItemView, AnswerTopic> = {
  top: 'top_items',
  lapsed: 'lapsed_items',
  smallest: 'smallest_items',
};

interface TopicFraming {
  // phrased so it is still true when the figures are good news
  why: string;
  action: string;
}

const TOPIC: Record<AnswerTopic, TopicFraming> = {
  sales_headline: {
    why: 'This is the size of the account as it stands, and it is what every other figure has to be read against.',
    action: 'Set what you want from this account against where it is now rather than against last year.',
  },
  order_pattern: {
    why: 'How they order decides what the account costs to serve, and it survives because nobody raises it.',
    action: 'Raise the ordering pattern and offer a cleaner way to buy.',
  },
  margin: {
    why: 'Margin is the part of this account we control, so a point of it is worth more than the same money in new spend.',
    action: 'Look at the lines dragging the margin down before talking about the account total.',
  },
  product_breadth: {
    why: 'A group they buy nothing in is spend going elsewhere rather than spend that does not exist.',
    action: 'Pick one group they buy nothing in and find out who supplies it today.',
  },
  book_declines: {
    why: 'A fall spread thinly across several accounts is easy to miss one call at a time, and it is the same money as losing one big account.',
    action: 'Take the largest fall first and find out what changed there before working down the list.',
  },
  book_opportunity: {
    why: 'Where the openings sit decides which calls are worth making this week, rather than working the list in the order it happens to be in.',
    action: 'Start at the top of this list rather than the account you spoke to most recently.',
  },
  book_type_mix: {
    why: 'What a book is made of shapes which conversations repeat, and a type you hold a lot of is a pitch worth getting right once.',
    action: 'Work out which type is worth building a repeatable conversation around.',
  },
  book_assignments: {
    why: 'Knowing the shape of the book is what makes the difference between working it and working whoever called last.',
    action: 'Check the accounts you have not spoken to recently against the ones carrying the most.',
  },
  book_largest: {
    why: 'The accounts carrying the most are the ones where a small percentage move is worth more than a big move anywhere else.',
    action: 'Take the top one or two and look at what they are NOT buying rather than what they are.',
  },
  book_largest_gp: {
    why: 'The accounts earning the most gross profit are where a point of margin lost costs the most, whatever their sales.',
    action: 'Take the top one or two and check their margin has held against last year before chasing more volume.',
  },
  book_smallest: {
    why: 'An account that already buys a little from you knows how you work, so more of its spend is closer to hand than a new account.',
    action: 'Pick one or two from the list and ask what they buy elsewhere that you could quote.',
  },
  book_group_gap: {
    why: 'An account already buying one line from you trusts you with the job, and the line it buys nowhere from you is the easiest next conversation.',
    action: 'Take the largest buyer on this list and ask who supplies the other line on their jobs.',
  },
  book_orders_up_sales_down: {
    why: 'More orders on less money means smaller orders, and each one costs the same to pick, pack and invoice as a large one.',
    action: 'Take the top account and look at what their orders were made up of this year against last before the next call.',
  },
  book_one_order: {
    why: 'An account that bought once already knows how to buy from you, so asking about the second order is a shorter conversation than winning a new one.',
    action: 'Take the largest single order on the list and ask what that job was and what is coming next.',
  },
  book_group_stopped: {
    why: 'A group an account bought most months and then dropped has gone somewhere, and their data shows that it stopped but not why.',
    action: 'Ask the first account on the list what they use now for that group and when they last needed it.',
  },
  book_growth: {
    why: 'An account growing fast is buying more of something, and their data shows how much more but not what changed for them.',
    action: 'Ask the first account on the list what is driving the extra buying and what else that work will need.',
  },
  book_group_opportunity: {
    why: 'Each line is an account buying less in this group than accounts like it do, so the gap is room already proven next door rather than a guess.',
    action: 'Ask the first account on the list who supplies this group to them today, and what it would take to quote the next job.',
  },
  book_week_plan: {
    why: 'Each line is a whisper their data raised on one of your accounts, so the week starts where the most is at stake rather than with whoever called last.',
    action: 'Ask me to brief you on the first account before you call, so you go in with the rest of what their data says about it.',
  },
  book_sales_between: {
    why: 'Accounts inside a band of sales are a list their data can give exactly, though not why any of them sits there.',
    action: 'Look at the first account on the list and check whether that level of buying is what you expected from it.',
  },
  book_open_quotes: {
    why: 'A quote is a sale already priced, and their data does not say which quotes have since turned into orders.',
    action: 'Call about the largest quote first and confirm whether the project is still going ahead.',
  },
  book_call_first: {
    why: 'An account on more than one of these lists is telling you something twice, and their data shows the signals but not what is behind them.',
    action: 'Open the first call with the signal that carries the largest figure and ask what changed.',
  },
  book_margin_down: {
    why: 'Growth bought with price is margin given away, and on a large account a few points is more gross profit than a small account earns in a year.',
    action: 'Take the top account and check whether the lower margin comes from its mix or from its price before the next quote.',
  },
  book_returns: {
    why: 'Returns cost twice, once in the credit and again in the handling, and a pattern of them usually points at one product or one job going wrong.',
    action: 'Look at what the top account sent back before the next order goes out.',
  },
  book_stopped: {
    why: 'An account that has bought nothing all year still knows who you are, and winning one back is usually cheaper than finding a new one.',
    action: 'Call the largest on this list first and ask what changed since they last bought.',
  },
  book_top_items: {
    why: 'What the book already buys most of is the shortest route into the accounts that do not buy it yet, because someone nearby has already said yes to it.',
    action: 'Take the top line here to the accounts that are not buying it at all.',
  },
  book_group_items: {
    why: 'What the book already buys in a group is the shortest route into the accounts that do not buy it yet, because someone nearby has already said yes to it.',
    action: 'Take the top line here to the accounts in this group that are not buying it.',
  },
  book_group_leaders: {
    why: 'Who already buys a line tells you who to take the next one to, and the accounts below the top of this list are the ones with room in it.',
    action: 'Look at what the leaders buy in this group and take the same conversation to the accounts underneath them.',
  },
  sale_base: {
    why: 'An account built on a few lines bought steadily behaves differently from one built on a long tail bought once, and the two need different conversations.',
    action: 'Work out whether the steady lines are secure before chasing anything new.',
  },
  fulfilment: {
    why: 'How an order is fulfilled decides both the lead time they see and what the line earns.',
    action: 'Check whether the lines going direct would be better held in stock for them.',
  },
  trend: {
    why: 'The direction of travel shows up in the numbers well before anyone mentions it on a call.',
    action: 'Ask what changed on their side, rather than assuming it was price.',
  },
  opportunity_total: {
    why: 'Each line is spend accounts like this one already put through you, so the total is room proven next door rather than money to expect.',
    action: 'Take the largest line into the next call and ask who supplies it to them today.',
  },
  returns: {
    why: 'Returns cost the margin twice, and the reason behind them is usually something we can fix.',
    action: 'Find out what is coming back and why, before it becomes the reason they shop elsewhere.',
  },
  product_group_gaps: {
    why: 'A gap group is the cheapest place to grow this account, since they already buy from us.',
    action: 'Take one gap group into the next call and ask who supplies it today.',
  },
  product_groups: {
    why: 'What they buy across shows how much of their business we hold, rather than how much they spend.',
    action: 'Compare the groups they buy with the ones they do not, and pick the closest neighbour.',
  },
  group_size: {
    why: 'The largest groups are where a small move is worth the most, so they are the ones to defend first.',
    action: 'Protect the biggest group first, then look at what sits next to it.',
  },
  group_growth: {
    why: 'Growth in a group is usually a project or a supplier switch, and both are worth knowing about while they are live.',
    action: 'Find out what is behind the growth and whether more of it is available.',
  },
  group_decline: {
    why: 'Spend moving out of a group is easier to defend now than to win back later.',
    action: 'Ask what changed in this category before the next order goes in.',
  },
  group_drift: {
    why: 'A mix that has moved is the account telling you something changed, and it says it before anyone mentions it on a call.',
    action: 'Take the two that moved furthest and ask what changed, whichever way they went.',
  },
  group_concentration: {
    why: 'An account leaning on one group is exposed, and so are we if that group moves.',
    action: 'Broaden the account into a second group before the first one is at risk.',
  },
  group_margin: {
    why: 'A group can be large and still earn nothing, so what an account buys most of is not the same as what it returns.',
    action: 'Check the biggest groups are earning what the better ones do before chasing more volume through them.',
  },
  group_margin_low: {
    why: 'The weakest rate is worth knowing next to what the group is worth, since a poor rate on a small line costs less than a fair one on a big line.',
    action: 'Take the weakest rate that sits on real volume and find out what put it there.',
  },
  group_margin_change: {
    why: 'Their data holds what each line sold for and what it cost, not why either moved, so whether a fall is price or cost is a question rather than a finding.',
    action: 'On the line that fell furthest, check whether the sell price or the supplier cost moved before deciding what to raise.',
  },
  price_method: {
    why: 'How a line is priced decides whether the margin on it is a decision or an accident.',
    action: 'Get the lines they buy most often onto a priced agreement.',
  },
  period_sales: {
    why: 'A window this short says what is happening now rather than what the account looks like on paper.',
    action: 'Read this window against how the account normally runs before acting on it.',
  },
  pricing_risk: {
    why: 'Price sitting below the model price is recoverable without winning any new business.',
    action: 'Take the pricing conversation now, before the next quote goes out.',
  },
  frequent_items: {
    why: 'The lines they buy again and again are the ones worth putting on an agreement or a standing order.',
    action: 'Offer a standing arrangement on the lines they reorder most.',
  },
  top_items: {
    why: 'Their biggest lines are the ones a competitor would quote first, so they are the ones to hold.',
    action: 'Check we are still competitive on the lines carrying the account.',
  },
  lapsed_items: {
    why: 'A line they used to buy and no longer do is a switch rather than a saving, until they say otherwise.',
    action: 'Ask what happened to the lines that stopped, rather than assuming they stopped needing them.',
  },
  smallest_items: {
    why: 'A line they buy a little of is one they buy somewhere else in volume, until there is a reason it is small.',
    action: 'Ask what would have to be true for these to be worth more, rather than treating them as settled.',
  },
  recommendation: {
    why: 'A recommendation is only as good as the figures under it, and the ones here are theirs.',
    action: 'Lead with the one thing the figures point at, and hold the rest for the next conversation.',
  },
  item_history: {
    why: 'What they actually bought settles the question, and it is the detail a rep gets asked for on the call.',
    action: 'Answer the query on the call from these lines rather than promising to come back.',
  },
};

const WHY: Record<WhisperCategory, string> = {
  Revenue: 'This is spend going somewhere else rather than budget they do not have, so it is winnable rather than absent.',
  Operations: 'Order behaviour like this costs margin quietly, and it usually survives because nobody has raised it.',
  Pricing: 'Price sits below where comparable accounts land, so the gap is recoverable without winning any new business.',
  Trending: 'A move this direction usually shows up in the numbers well before anyone mentions it on a call.',
  Monthly: 'A single month is a prompt rather than a pattern, and it is cheap to ask about while it is recent.',
  Briefing: 'These are the openings with the most behind them, ranked so the call starts with the biggest.',
  Inventory: 'Stock decisions get made once and then stick, so being late to the conversation is expensive.',
  Quotes: 'A quote is a sale already priced, and one left without a follow up is often bought somewhere else.',
};

const ACTION: Record<WhisperCategory, string> = {
  Revenue: 'Lead with this category and find out who is supplying it today.',
  Operations: 'Raise the ordering pattern and offer a cleaner way to buy.',
  Pricing: 'Take the pricing conversation now, before the next quote goes out.',
  Trending: 'Ask what changed on their side, rather than assuming it was price.',
  Monthly: 'Check whether the month was a one off while they can still remember it.',
  Briefing: 'Open on the first item and let it set the agenda for the call.',
  Inventory: 'Ask what they are holding and whether we should be stocking it instead.',
  Quotes: 'Confirm where the largest quote stands and when they expect to order.',
};

const DECLINING = 'Revenue is moving away from this account, and it is easier to defend now than to win back later.';

export interface FramingInput {
  category: WhisperCategory | null;
  topic?: AnswerTopic;
  source: AnswerBasis;
  hasFacts: boolean;
  incomplete: boolean;
  declining?: boolean;
}

export function frame(input: FramingInput): AnswerFraming {
  const category = input.category ?? 'Briefing';

  if (!input.hasFacts) {
    return { whyItMatters: null, recommendedAction: null, confidence: 'low', basis: [input.source] };
  }

  const topic = input.topic ? TOPIC[input.topic] : null;
  const whyItMatters = input.declining ? DECLINING : (topic?.why ?? WHY[category]);
  const recommendedAction = topic?.action ?? ACTION[category];

  const basis: AnswerBasis[] = [input.source, 'inference from the account profile'];

  return {
    whyItMatters,
    recommendedAction,
    confidence: input.incomplete ? 'medium' : 'high',
    basis,
  };
}

// read off the value, whatever the wording
export function looksDeclining(facts: readonly { key: string; value: number | null }[]): boolean {
  return facts.some((f) => f.key.toLowerCase().includes('change') && (f.value ?? 0) < 0);
}
