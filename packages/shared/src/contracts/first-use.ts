// the owner guide to using Nudge, kept as fixed text since a web search described features the product does not have
export const CAPABILITIES_ANSWER = [
  "Using me is easy. Just talk to me like you would a colleague. Ask me questions, tell me what you're trying to accomplish, or ask for help with a customer. You don't need any special commands.",
  'For example, you could ask me, "What did ABC Electric buy over the past year?" or "Which of my customers are buying less than they used to?"',
  'You can ask me to find opportunities, like "What products should I be selling this customer that they\'re not currently buying?" or "Where do I have declining sales that I should target?". I can even provide details on open quotations and inventory availability if I\'ve been given access to that data.',
  "I can also help with product knowledge. Ask me to explain a product, compare manufacturers, recommend alternatives, or help you answer a customer's technical question.",
  "And if you're heading into a meeting, ask me to research the customer, identify opportunities, and suggest some good questions to ask.",
  "The important thing is, we're having a conversation. You can ask follow-up questions, dig deeper, or change direction whenever you want. Just remember I'm an AI chatbot, so when you ask me questions make sure you're clear in what you want, and you've given me all the details, so you don't get frustrated if I ask for clarification or can't answer your question. I try my best to understand what you're asking, but the more clarity the better my response.",
  "So, let's get started. Tell me about a customer you're working with, or ask me where your biggest sales opportunities are. I'll take it from there. I'm here to help you be successful!",
].join('\n\n');

// the guide read out in full runs past two minutes, so voice says these of its sentences, inside the 60 second cap
export const CAPABILITIES_SPOKEN = [
  "Using me is easy. Just talk to me like you would a colleague. Ask me questions, tell me what you're trying to accomplish, or ask for help with a customer. You don't need any special commands.",
  'For example, you could ask me, "What did ABC Electric buy over the past year?" or "Which of my customers are buying less than they used to?"',
  'I can also help with product knowledge.',
  "And if you're heading into a meeting, ask me to research the customer, identify opportunities, and suggest some good questions to ask.",
  "The important thing is, we're having a conversation. You can ask follow-up questions, dig deeper, or change direction whenever you want.",
  "So, let's get started. Tell me about a customer you're working with, or ask me where your biggest sales opportunities are. I'll take it from there.",
].join(' ');

export const TERMS_ANSWER = [
  '**Openings** are the opportunities the Data Whispers engine has found on an account, ranked by how much they could be worth, so a briefing starts with the biggest.',
  '**The opportunity behind an account** is those added up, used to rank your accounts against each other.',
  '**Neither is guaranteed.** Each is an estimate. Most compare what an account buys, or what it pays, with similar accounts of the same type, and assume it could come up to their level. Some openings also cover the same ground as others, so the total is best read as a way to rank accounts, not as money you can expect to win.',
].join('\n\n');

export function spokenFrom(written: string): string {
  return written
    .replace(/\*\*/g, '')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\n+/g, ' ');
}

// a question naming an account is about that account, so "what can you do for Charter Steel" is not the first-use question
const NAMES_AN_ACCOUNT = /\b(?:for|about|on)\s+[A-Z][\w&.-]*/;

const WHAT_YOU_DO =
  /\bwhat\s+(?:can|could)\s+(?:you|u|nudge)\s+(?:help(?:\s+me)?\s+with|do|help\s+me\s+do)\b|\bwhat\s+(?:do|does)\s+(?:you|nudge)\s+do\b|\bhow\s+(?:should|do|can)\s+i\s+(?:get\s+started|start|use\s+(?:you|nudge|this))\b|\bi'?m\s+new\s+to\s+(?:nudge|this)\b|\bwhat\s+are\s+you\s+able\s+to\s+do\b|\bhow\s+(?:can|do)\s+you\s+help(?:\s+me)?\s*[?.!]*$/i;

// Live can forward a greeting, a help question and a lookup in one transcript with no sentence breaks
const NEXT_BUSINESS_QUESTION =
  /^[\s,.!?;]*(?:(?:and|then|so|um|uh)\b[\s,.!?;]*)*(?:for\s+(?:account|customer)\b[^.!?]+?\s+)?(?:how\s+(?:much|many)|(?:what|which|where|when)\s+(?:did|does|do|is|are|was|were|should)|(?:show|tell|give|brief)\s+me|compare)\b[\s\S]*\b(?:accounts?|customers?|sales|margin|orders?|buy|bought|purchas(?:e[ds]?|ing)|items?|products?|quotes?|invoices?|returns?)\b/i;

export function asksWhatYouCanDo(text: string): boolean {
  const t = String(text ?? '');
  const help = WHAT_YOU_DO.exec(t);
  return help !== null && !NAMES_AN_ACCOUNT.test(t) && !NEXT_BUSINESS_QUESTION.test(t.slice(help.index + help[0].length));
}

const OUR_TERMS = /\bopportunit(?:y|ies)\s+behind\b|\bopenings?\b/i;
const ASKS_MEANING =
  /\bmean(?:s|ing|t)?\b|\bdefin\w*\b|\bguarantee\w*\b|\bwhat\s+(?:is|are)\s+(?:an?\s+|the\s+)?(?:opening|openings|opportunity\s+behind)\b/i;

export function asksWhatTermsMean(text: string): boolean {
  const t = String(text ?? '');
  return OUR_TERMS.test(t) && ASKS_MEANING.test(t);
}
