export interface CalendarDraft {
  id: string;
  title: string;
  date: string;
  time: string;
  durationMinutes: number;
  timeZone: string;
  location: string;
  description: string;
  accountName?: string;
}

const EVENT = String.raw`(?:call|meeting|visit|follow[ -]?up|appointment)s?`;
// the words that may sit between the verb and the event, so "book their top items" and "my book should I call" never reach it
const BEFORE_EVENT = String.raw`(?:a|an|the|another|my|this|that|next|quick|short|brief|new|phone|video|sales|site|account|review|intro|catch[ -]?up|follow[ -]?up|\d{1,3}[ -]?(?:minutes?|mins?|hours?|hrs?))`;
const BOOKS_AN_EVENT = new RegExp(
  String.raw`\b(?:schedule|schedual|set[ -]?up|book(?:\s+in)?|arrange|reschedule|cancel)\s+(?:${BEFORE_EVENT}\s+){0,3}${EVENT}\b`,
  'i',
);
const REMINDS_TO_ACT = /\bremind me\b(?:\s+\w+){0,3}?\s+to\s+(?:call|ring|phone|visit|meet|email|follow[ -]?up|check in)\b/i;

// a request for a calendar draft is a scheduling verb with an event as its object, and the draft is a proposal the rep saves, never a write
export function asksToSchedule(text: string): boolean {
  if (/\b(?:show|view|list)\b.{0,30}\b(?:calendar|upcoming meetings|appointments)\b/i.test(text)) return true;
  if (/\badd (?:this|it|that)\b.{0,25}\b(?:calendar|schedule|diary)\b/i.test(text)) return true;
  return BOOKS_AN_EVENT.test(text) || REMINDS_TO_ACT.test(text);
}
