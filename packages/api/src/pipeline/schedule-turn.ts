import type { CustomerRef, GeneratedAnswer, PermissionScope } from '@nudge/shared';
import { mentionsName, prepareDraft } from '../calendar/calendar-time';
import type { ConversationStateStore } from '../conversation/state.store';
import type { EntityResolutionService } from '../resolution/entity-resolution.service';
import { CONVERSATION } from './pipeline-result';
import type { PipelineResult } from './pipeline-result';

// a calendar draft for the account the words name, an @ selection, or the account in play, built in code with no model and no tool
export async function scheduleTurn(
  resolver: Pick<EntityResolutionService, 'accountList'>,
  stateStore: ConversationStateStore,
  sessionId: string,
  scope: PermissionScope,
  text: string,
  timeZone: string,
  selected: readonly CustomerRef[],
): Promise<PipelineResult> {
  // the chat's saved memory is restored before the pipeline runs, so "schedule a follow-up with them" knows who they are
  const held = stateStore.getOrCreate(sessionId, scope);
  held.pendingChart = null;
  // a failed read of the book drafts the event with no account, which the rep can fill in on the card
  const book = selected.length ? [] : await resolver.accountList(scope).catch((): CustomerRef[] => []);
  const named = selected.length ? selected : book.filter((a) => mentionsName(text, a.name));
  const account =
    named.length === 1
      ? named[0]
      : named.length === 0 && (/\b(?:this|that|them|their|it)\b/i.test(text) || !/\b(?:with|for)\b/i.test(text))
        ? held.activeCustomer
        : undefined;
  const name = account && scope.custIds.includes(account.custId) ? account.name : undefined;
  const changing = /\b(?:reschedule|cancel|show|view|list)\b/i.test(text);
  if (account) held.activeCustomer = account;
  stateStore.save(held);
  const answer: GeneratedAnswer = {
    spoken: changing
      ? "I can't see or change your calendar. Please make that change in your calendar app."
      : 'Here is a follow-up ready to add to your calendar. Nothing is booked until you save it.',
    written: changing
      ? "I can't see or change your calendar. Please view, reschedule or cancel events in your calendar app."
      : "Here's a follow-up ready for your calendar. Nothing is booked until you save it there.",
    factualClaims: [],
    suggestedTalkingPoints: [],
    ...(changing ? {} : { schedule: prepareDraft(text, timeZone || 'UTC', name) }),
  };
  return {
    outcome: 'answered',
    answer,
    clarificationQuestion: null,
    clarificationOptions: [],
    asOf: null,
    intent: CONVERSATION,
    tool: null,
    resolvedCustId: null,
    resolvedCustomerName: null,
    spans: [],
    llmCalls: [],
  };
}
