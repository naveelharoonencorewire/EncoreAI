import { asksForAnItemTarget } from './revenue';

// the asks that route to a sensible intent and that no tool holds, where the category falls back to whispers and an SPA question comes back as margin text

export const UNSUPPORTED_TOPICS = ['spa_arrangement', 'price_overrides', 'sku_count', 'across_accounts'] as const;

export type UnsupportedTopic = (typeof UNSUPPORTED_TOPICS)[number];

export function isUnsupportedTopic(value: string): value is UnsupportedTopic {
  return (UNSUPPORTED_TOPICS as readonly string[]).includes(value);
}

export interface TopicGap {
  asked: string;
  verifyIn: string;
}

export const TOPIC_GAPS: Record<UnsupportedTopic, TopicGap> = {
  spa_arrangement: {
    asked: 'a ruling on whether their agreement price is right',
    verifyIn: 'the pricing agreement itself',
  },
  price_overrides: {
    asked: 'which individual prices were overridden',
    verifyIn: 'the order detail',
  },
  sku_count: {
    asked: 'a target for how many items they should buy',
    verifyIn: 'the account plan, since their peer figure is an average rather than a target',
  },
  across_accounts: {
    asked: 'that across your accounts',
    verifyIn:
      'them one account at a time. Across your book I can rank your largest accounts, the ones falling most, the ones with the most opportunity behind them, and your largest in a product group',
  },
};

// the classifier is told to set the topic beside a price method question and sometimes drops it, and a dropped gap reads as a complete answer
export function priceMethodGap(text: string): UnsupportedTopic | null {
  if (/overrid/i.test(text)) return 'price_overrides';
  if (/\bspas?\b|special pricing|pricing agreement|agreement price|their agreement/i.test(text)) return 'spa_arrangement';
  return null;
}

export function gapCaveat(topic: UnsupportedTopic): string {
  const gap = TOPIC_GAPS[topic];
  return `I don't have ${gap.asked} - you'd need to check ${gap.verifyIn}.`;
}

// voice has no classification step and cannot know what the rep asked, only which tool answered, so the result declares its own gaps
export function gapsBesideResult(tool: string, category?: string | null, focus?: string | null, words?: string | null): UnsupportedTopic[] {
  if (tool === 'GetWhispersByCategory' && category === 'Pricing') {
    return ['spa_arrangement', 'price_overrides'];
  }
  if (tool === 'GetPriceMethodMix') return ['spa_arrangement', 'price_overrides'];
  // the counts are the answer to how many they buy, and saying beside them that no target is held reads as the answer to a question not asked
  if (tool === 'GetRevenueSummary' && focus === 'product_breadth') return asksForAnItemTarget(words ?? '') ? ['sku_count'] : [];
  return [];
}

export function notCoveredLines(topics: readonly UnsupportedTopic[]): string[] {
  return topics.map((t) => `Not in this result: ${TOPIC_GAPS[t].asked}. If asked, say so and point at ${TOPIC_GAPS[t].verifyIn}.`);
}
