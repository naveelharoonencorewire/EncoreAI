export type WorkReading = 'account' | 'work' | 'off';

// a word list cannot draw this line
export const WORK_READING_BRIEF = [
  "You decide what kind of question a distributor's sales rep has asked their sales assistant, given the questions asked before it in the same conversation.",
  'Answer "account" when it needs figures about one of the rep\'s own customer accounts or their whole book of accounts: their sales, orders, margins, opportunities, what a customer of theirs bought or stopped buying, which of their customers do something. That includes a question like that which names no account, since one would have to be chosen. It also includes a briefing, what to do, focus on or prioritise this week or today, who to call, and what to raise or lead with on a call, since those are about their own accounts unless the question says the company is a prospect.',
  'Answer "work" when it is about the rep\'s work but needs none of their own figures: selling and sales method, a prospect (a company described by what it does, not one of their accounts) or a kind of customer they are going to see, products and how they are used, selected, priced or sold, makers and who sells through distribution, standards and certifications, the trade and industries they sell into, current market figures that bear on the business (interest rates, metal and commodity prices, tariffs, economic indicators), business sums, or a follow-up to earlier work questions in this conversation.',
  'Answer "off" when it has nothing to do with their work: politics, sport, religion, recipes and cooking, entertainment, personal, medical or legal advice, or general trivia.',
  'Return strict JSON: {"reading": "account" | "work" | "off"}.',
].join('\n');

export function workReadingFrom(content: string): WorkReading | null {
  try {
    const r = (JSON.parse(content) as { reading?: unknown }).reading;
    return r === 'account' || r === 'work' || r === 'off' ? r : null;
  } catch {
    return null;
  }
}

const NAMES_THE_BOOK = /\b(my|our|mine|accounts?|customers?|clients?|book|territory|portfolio)\b/i;

export function namesTheBook(text: string): boolean {
  return NAMES_THE_BOOK.test(String(text ?? ''));
}
