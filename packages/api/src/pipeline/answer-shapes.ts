import { CAUSE_NOT_IN_DATA, manufacturerOf } from '@nudge/shared';
import type { GeneratedAnswer, MessageOutcome, PortfolioEntry } from '@nudge/shared';

export const ANSWERING_OUTCOMES = new Set<MessageOutcome>(['answered', 'not_found']);

// a maker comes only from an item code the prefix map knows, so a bare number is said to name nobody, with no guessed brand
export function whoMakesThese(codes: readonly (string | null | undefined)[]): string {
  const makers = [...new Set(codes.map((c) => (c ? manufacturerOf(c)?.manufacturer : null)).filter((m): m is string => Boolean(m)))];
  const unnamed = codes.filter((c) => !c || !manufacturerOf(c)).length;
  if (makers.length === 0) return "Their item codes don't say who makes these, so I can't name a brand.";
  const named = makers.length === 1 ? makers[0] : `${makers.slice(0, -1).join(', ')} and ${makers[makers.length - 1]}`;
  return unnamed > 0
    ? `By their item codes, some of these are from ${named}, and the rest don't say who makes them.`
    : `By their item codes, these are from ${named}.`;
}

// a name typed in lower case is shown as the published text spells it, else with capitals, and one typed with any is shown as typed
export function shownName(name: string, published = ''): string {
  if (/[A-Z]/.test(name)) return name;
  const pattern = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const spelt = new RegExp(`(?<![\\w])${pattern}(?![\\w])`, 'i').exec(published)?.[0];
  return spelt && /[A-Z]/.test(spelt) ? spelt : name.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

// the reason for taking the top of the list is that row's own figures, already on screen, so the note serves no new number
export function startsWithTheTopRow(answer: GeneratedAnswer, row: PortfolioEntry): GeneratedAnswer {
  const fact = (key: string) => row.facts.find((f) => f.key === key) ?? null;
  const kind = fact('plan_kind')?.display;
  const money = fact('opportunity_gross_profit') ?? fact('opportunity_revenue');
  const said = fact('plan_said')?.display;
  const why = kind
    ? [kind, money ? `${money.display} in ${money.key === 'opportunity_gross_profit' ? 'gross profit' : 'revenue'}` : null]
        .filter(Boolean)
        .join(', ')
    : row.facts
        .filter((f) => f.value !== null && !f.key.startsWith('plan_'))
        .slice(0, 2)
        .map((f) => `${f.label} ${f.display}`)
        .join(', ');
  const lead = `I'd start with ${row.name}, first on that list${why ? `: ${why}` : ''}.`;
  const written = said ? `${lead} ${said}` : lead;
  return {
    ...answer,
    written: `${written}\n\n${answer.written}`,
    spoken: `${lead} ${answer.spoken}`,
    factualClaims: [...answer.factualClaims, lead],
  };
}

// a view whose read came back empty says so in a sentence with no figure, no framing and no rows, where an answer holding something has at least one
export function holdsNothing(answer: GeneratedAnswer | null): boolean {
  return answer !== null && answer.factualClaims.length === 0 && !answer.framing && !/^- /m.test(answer.written);
}

export function say(text: string): GeneratedAnswer {
  return { spoken: text, written: text, factualClaims: [], suggestedTalkingPoints: [] };
}

// "that group" taken as the first group shown is a reading of the words, so the answer says which group it took
export function saysWhichGroup(answer: GeneratedAnswer, group: string): GeneratedAnswer {
  const note = `Taking ${group}, the first group shown.`;
  return { ...answer, written: `${note}\n\n${answer.written}`, spoken: `${note} ${answer.spoken}` };
}

export function withCauseNotInData(answer: GeneratedAnswer): GeneratedAnswer {
  const rows = answer.written.split('\n');
  const at = rows[0]?.startsWith('## ') ? 1 : 0;
  const written = [...rows.slice(0, at), CAUSE_NOT_IN_DATA, '', ...rows.slice(at)].join('\n');
  return { ...answer, spoken: `${CAUSE_NOT_IN_DATA} ${answer.spoken}`, written };
}
