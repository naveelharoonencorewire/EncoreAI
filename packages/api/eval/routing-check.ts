import { isPeriodWindow, isUnsupportedTopic, jobKey, priceMethodGap } from '@nudge/shared';
import type { ConversationState, IntentName } from '@nudge/shared';
import type { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import type { RoutingCase } from './routing-cases';

// classification only against the real model, since the offline fake is the same regex the assertions would be written from

function stateWith(c: RoutingCase): ConversationState | null {
  const name = c.activeCustomer;
  if (!name) return null;
  const earlier = c.earlier ?? [];
  return {
    sessionId: 'routing-eval',
    activeCustomer: { custId: 0, name, customerType: null },
    lastIntent: null,
    pendingClarification: null,
    pendingFollowUp: null,
    clarifyStreak: 0,
    turnNotes: earlier.map((e, i) => ({
      turn: i + 1,
      asked: e.asked,
      got: e.got,
      custId: e.account === name ? 0 : null,
      account: e.account ?? null,
      said: '',
    })),
    memoryNote: c.note ? { text: c.note, turn: earlier.length, custId: 0 } : null,
    jobFacts: c.job ? { [jobKey(0)]: c.job } : null,
  } as unknown as ConversationState;
}

export interface Routed {
  intent: string;
  focus?: unknown;
  itemSort?: unknown;
  itemView?: unknown;
  entities?: { productName?: unknown; customerName?: unknown; period?: unknown };
  groupView?: unknown;
  portfolioView?: unknown;
  periodWindow?: unknown;
  unsupportedTopic?: unknown;
  researchNeeds?: unknown;
  alsoAsked?: Array<{ intent?: string }>;
}

export function check(c: RoutingCase, got: Routed): string[] {
  const errs: string[] = [];
  if (c.expect.intent && got.intent !== c.expect.intent) {
    errs.push(`intent ${got.intent} != ${c.expect.intent}`);
  }
  if (c.expect.intentIn && !c.expect.intentIn.includes(got.intent as IntentName)) {
    errs.push(`intent ${got.intent} not in ${c.expect.intentIn.join(', ')}`);
  }
  const named = c.expect.customerNameFor?.[got.intent as IntentName];
  if (named && String(got.entities?.customerName ?? '').toLowerCase() !== named.toLowerCase()) {
    errs.push(`customerName ${String(got.entities?.customerName)} != ${named} for ${got.intent}`);
  }
  if (c.expect.notIntent && got.intent === c.expect.notIntent) {
    errs.push(`intent must not be ${c.expect.notIntent}`);
  }
  if (c.expect.focus && got.focus !== c.expect.focus) {
    errs.push(`focus ${String(got.focus)} != ${c.expect.focus}`);
  }
  if (c.expect.itemSort && got.itemSort !== c.expect.itemSort) {
    errs.push(`itemSort ${String(got.itemSort)} != ${c.expect.itemSort}`);
  }
  if (c.expect.itemView && got.itemView !== c.expect.itemView) {
    errs.push(`itemView ${String(got.itemView)} != ${c.expect.itemView}`);
  }
  if (c.expect.productName && String(got.entities?.productName ?? '').toLowerCase() !== c.expect.productName.toLowerCase()) {
    errs.push(`productName ${String(got.entities?.productName)} != ${c.expect.productName}`);
  }
  if (c.expect.customerName && String(got.entities?.customerName ?? '').toLowerCase() !== c.expect.customerName.toLowerCase()) {
    errs.push(`customerName ${String(got.entities?.customerName)} != ${c.expect.customerName}`);
  }
  if (c.expect.portfolioView && got.portfolioView !== c.expect.portfolioView) {
    errs.push(`portfolioView ${String(got.portfolioView)} != ${c.expect.portfolioView}`);
  }
  if (c.expect.groupView && got.groupView !== c.expect.groupView) {
    errs.push(`groupView ${String(got.groupView)} != ${c.expect.groupView}`);
  }
  // The pipeline also accepts a canonical window in entities.period when periodWindow is absent.
  const period = got.entities?.period;
  const window = got.periodWindow ?? (typeof period === 'string' && isPeriodWindow(period) ? period : undefined);
  if (c.expect.periodWindow && window !== c.expect.periodWindow) {
    errs.push(`periodWindow ${String(window)} != ${c.expect.periodWindow}`);
  }
  if (c.expect.researchNeeds && got.researchNeeds !== c.expect.researchNeeds) {
    errs.push(`researchNeeds ${String(got.researchNeeds)} != ${c.expect.researchNeeds}`);
  }
  if (c.expect.alsoAsked) {
    const halves = (got.alsoAsked ?? []).map((h) => h.intent);
    if (!halves.includes(c.expect.alsoAsked)) {
      errs.push(`alsoAsked ${halves.join(',') || 'none'} is missing ${c.expect.alsoAsked}`);
    }
  }
  // null is a real expectation here, an ordinary question must not be marked as a gap
  if (c.expect.unsupportedTopic !== undefined) {
    const raw = (got.unsupportedTopic as string | null | undefined) ?? null;
    const sane = raw && isUnsupportedTopic(raw) ? raw : null;
    const topic = sane ?? (got.intent === 'price_method' ? priceMethodGap(c.text) : null);
    if (topic !== c.expect.unsupportedTopic) {
      errs.push(`unsupportedTopic ${String(topic)} != ${String(c.expect.unsupportedTopic)}`);
    }
  }
  return errs;
}

export async function routeCase(llm: OpenAiLlmProvider, c: RoutingCase): Promise<{ got: Routed; errs: string[] }> {
  const got = (await llm.classify({ text: c.text, state: stateWith(c) })) as unknown as Routed;
  return { got, errs: check(c, got) };
}
