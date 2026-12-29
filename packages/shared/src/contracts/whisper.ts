import type { WhisperCategory } from '../intents';
import type { AnswerFraming } from './answer-framing';
import type { PendingMore } from './conversation-state';
import type { TableSourceRef, TableSourceSnapshot } from './table-sources';

export interface Whisper {
  id: string;
  // MainCustLst.cust_id, the join spine
  custId: number;
  customerName: string;
  // NudgeWhispers.whisp_typ
  category: WhisperCategory;
  // WhisperChanIndx.channel_id, the analytic type
  channelId: number;
  channelDescription: string;
  text: string;
  // the short form, preferred for the spoken answer because it states the period its figure covers where the long form leaves it off
  shortText: string | null;
  spokenText: string | null;
  productCategory: string | null;
  // the item a sentence Nudge wrote names, with the group it is filed under, so voice can say the group in place of the code
  item?: { code: string; group: string | null };
  // kept apart from realisticOpportunity, a total has to sum the same basis the rep was quoted
  opportunityGap: number | null;
  // impact figures, quoted verbatim and never recomputed
  realisticOpportunity: number | null;
  revenueImpact: number | null;
  grossProfitImpact: number | null;
  rank: number | null;
  evidence: WhisperEvidence;
}

export interface WhisperEvidence {
  asOf: string;
  source: string;
}

export interface CustomerRef {
  custId: number;
  name: string;
  customerType: string | null;
  // entity_cust_id, the account number their reps already type into the texting service, and NOT the internal custId
  accountNumber?: string | null;
}

export interface AccountIdentity {
  accountNumber: string | null;
  customerType: string | null;
  topGroups: string[];
}

// their type field reads "type-subtype", so a placeholder such as "No Type Listed-" or an empty subtype shows only what it says
export function shownCustomerType(raw: string | null | undefined): string | null {
  const t = String(raw ?? '')
    .trim()
    .replace(/\s*-+$/, '');
  const at = t.indexOf('-');
  const head = (at < 0 ? t : t.slice(0, at)).trim();
  const sub = at < 0 ? '' : t.slice(at + 1).trim();
  const placeholder = /^(?:no type(?: listed)?|n\/a|none|unknown|not stated|not listed)$/i.test(head);
  if (placeholder) return sub || null;
  return t || null;
}

export function identityLine(identity: AccountIdentity | undefined): string | null {
  if (!identity) return null;
  const parts: string[] = [];
  const type = shownCustomerType(identity.customerType);
  if (identity.accountNumber) parts.push(`Account ${identity.accountNumber}`);
  if (type) parts.push(type);
  if (identity.topGroups.length > 0) parts.push(`buying ${joinGroups(identity.topGroups)}`);
  return parts.length === 0 ? null : `${parts.join(', ')}.`;
}

// the account number is left out of speech on purpose, since a rep who is driving cannot write one down
export function spokenIdentity(identity: AccountIdentity | undefined): string | null {
  if (!identity) return null;
  const parts: string[] = [];
  const type = shownCustomerType(identity.customerType);
  if (type) parts.push(type);
  if (identity.topGroups.length > 0) parts.push(`buying ${joinGroups(identity.topGroups)}`);
  return parts.length === 0 ? null : `${parts.join(', ')}.`;
}

function joinGroups(groups: readonly string[]): string {
  if (groups.length === 1) return groups[0];
  return `${groups.slice(0, -1).join(', ')} and ${groups[groups.length - 1]}`;
}

export interface WhisperBundle {
  customer: CustomerRef;
  identity?: AccountIdentity;
  category: WhisperCategory | null;
  whispers: Whisper[];
  // data coverage date, from SrcMaxDate
  asOf: string;
  partial: boolean;
  // how many the category holds, which is not the number served
  total?: number;
  startAt?: number;
  nextStartAt?: number | null;
  // the group the rep named when none of the feed was about it, so the whole feed was served instead
  groupMissed?: string;
}

export function feedPageLine(startAt: number, shown: number, total: number, more: boolean): string {
  const range = shown === 1 ? `${startAt}` : `${startAt} to ${startAt + shown - 1}`;
  return `Showing ${range} of ${total}.${more ? ' Say more for the next few.' : ''}`;
}

export interface GeneratedAnswer {
  tableSources?: TableSourceRef[];
  tableSnapshots?: TableSourceSnapshot[];
  chart?: import('./answer-chart').AnswerChart;
  // validated data for this answer's optional Visualize action, kept collapsed until selected
  availableChart?: import('./answer-chart').AnswerChart;
  schedule?: import('./calendar').CalendarDraft;
  brief?: import('./visit-brief').VisitBrief;
  // the one account an answer is about, so the screen can offer a visit brief for it
  account?: { custId: number; name: string; accountNumber?: string };
  spoken: string;
  written: string;
  // Words received from GPT Live, kept separate from the validated answer and its speech script.
  liveTranscript?: string;
  factualClaims: string[];
  suggestedTalkingPoints: string[];
  framing?: AnswerFraming;
  heldBack?: PendingMore;
  identity?: { name: string; written: string; spoken: string | null; customerType: string | null };
  // each way the answer writes an item code, with what voice says in its place, since a code read aloud is spelt out a character at a time
  spokenItems?: SpokenItem[];
}

export interface SpokenItem {
  shown: string;
  said: string;
}
