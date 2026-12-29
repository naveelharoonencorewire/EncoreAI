import { ACCOUNT_SEARCH_QUERY_MAX, clarifyQuestion } from '@nudge/shared';
import type { TurnContext } from './turn-context';
import type { PipelineResult } from './pipeline-result';

export async function accountSearch(t: TurnContext): Promise<PipelineResult | null> {
  const { text, state, scope, deps, timed, mark } = t;
  const match =
    /\b(?:accounts?|customers?)\s+(?:with\s+(?:the\s+)?(?:word|name)|containing|matching|named|called)\s+(?:the\s+)?(?:word\s+|name\s+)?(.+?)(?:\s+in\s+(?:it|them|their\s+names?))?[.!?]*$/i.exec(
      text,
    );
  const query = /\b(?:give|show|list|find|search)\b/i.test(text) ? match?.[1].trim().replace(/^["']|["']$/g, '') : null;
  const pending = state.pendingClarification;
  const repeat =
    pending?.expecting === 'customer' &&
    pending.candidates?.length &&
    /\b(?:options?|choices?|matches)\b|\b(?:give|show|read|list|repeat)\b.*\b(?:them|those)\b/i.test(text);
  if ((!query || query.length > ACCOUNT_SEARCH_QUERY_MAX) && !repeat) return null;

  let options = pending?.candidates ?? [];
  let question = pending?.question ?? '';
  if (query && query.length <= ACCOUNT_SEARCH_QUERY_MAX) {
    const found = await timed('resolve', 'ok', () => deps.resolver.searchAccounts(query, scope));
    options = found.candidates.map((c) => `${c.name} (${c.label})`);
    question =
      options.length === 0
        ? `I couldn't find an account matching "${query}" in your access. Give me more of its name.`
        : found.hasMore
          ? 'These are the first matching accounts. Choose one, or give me more of the name to narrow the search.'
          : clarifyQuestion(options, options.length);
    state.activeCustomer = null;
    state.pendingChart = null;
    state.pendingClarification = { question, expecting: 'customer', candidates: options, originalText: pending?.originalText };
    state.spokenChoiceOffset = 0;
    deps.stateStore.save(state);
  }
  mark('resolve', 'ok', query ? 'searched the permitted account names' : 'repeated the account choices already offered');
  return {
    outcome: 'clarify',
    answer: null,
    clarificationQuestion: question,
    clarificationOptions: options,
    asOf: null,
    intent: 'clarification_required',
    tool: null,
    resolvedCustId: null,
    resolvedCustomerName: null,
    spans: t.spans,
    llmCalls: [],
  };
}
