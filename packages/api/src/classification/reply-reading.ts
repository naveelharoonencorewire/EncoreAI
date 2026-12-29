export interface ReplyReadingInput {
  reply: string;
  // the options the held question offered, empty when none is held
  options: readonly string[];
  // the answer just given, as what it is and the period it covers, when there is one
  lastAnswer: string | null;
}

export interface ReplyReading {
  option: string | null;
  asksPeriod: boolean;
}

export const NO_READING: ReplyReading = { option: null, asksPeriod: false };

// the two readings of an order history question naming no item or invoice, picked between by the reader as offered options are
export const ITEM_OR_INVOICE_READING = 'The order lines of one item or invoice, or a list of their invoices or orders';
export const ACCOUNT_SALES_READING = 'How much they have bought in total';

export const REPLY_READING_BRIEF = [
  'A sales rep is replying to an assistant.',
  'If options are listed, the assistant asked the rep to pick one. Return the option the reply picks, written exactly as listed, or null if it picks none of them.',
  'If an answer just given is described, first decide what the reply wants: a new figure, or only to know which period the figure already given covers.',
  'A new figure is sales, a total or an amount for any period, item or account, such as "and for 2024?", "how did March go?" or "how much were they buying before that?", even when the period it names is one the answer might cover.',
  'Only the period of the figure already given is a question about that figure itself, such as "does that cover this year?" or "which dates is that?".',
  'asksPeriod is true only for the second.',
  'Answer with JSON only: {"option": "..." or null, "asksPeriod": true or false}',
].join('\n');

export function replyReadingPrompt({ reply, options, lastAnswer }: ReplyReadingInput): string {
  return [
    ...(options.length > 0 ? ['Options:', ...options.map((o) => `- ${o}`)] : ['Options: none']),
    `Answer just given: ${lastAnswer ?? 'none'}`,
    `Reply: ${reply}`,
  ].join('\n');
}

// only an option offered counts, so the model can choose among them but never name a new one
export function replyReadingFrom(content: string, options: readonly string[]): ReplyReading {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return NO_READING;
  }
  const { option, asksPeriod } = (parsed ?? {}) as { option?: unknown; asksPeriod?: unknown };
  const said = typeof option === 'string' ? option.trim().toLowerCase() : null;
  return {
    option: said ? (options.find((o) => o.trim().toLowerCase() === said) ?? null) : null,
    asksPeriod: asksPeriod === true,
  };
}
