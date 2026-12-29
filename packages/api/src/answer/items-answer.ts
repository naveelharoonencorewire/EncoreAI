import { daysPhrase } from '@nudge/shared';
import type { AccountItemList, GeneratedAnswer } from '@nudge/shared';
import { frame } from './framing';
import type { AnswerTopic } from './framing';
import { namedItemsSaid, shownItem, spokenItemNames, spokenItems } from './speakable';
import { heldBack, compose } from './answer-layout';

// most accounts have nothing that clears their thirteen-a-year threshold, and saying so is a real answer
export function frequentItemsAnswer(list: AccountItemList): GeneratedAnswer {
  if (list.items.length > 0) return itemsAnswer(list, 'frequent_items');
  const msg = `Nothing at ${list.customer.name} is ordered often enough to flag.`;
  return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
}

// an empty lapsed list means nothing they used to buy has gone quiet, which is an answer and not missing data
export function nothingStoppedSaid(name: string): string {
  return `Nothing ${name} used to buy has gone without an order in the last six months.`;
}

// the spoken form says the maker and group so voice never reads out SKU numbers
export function itemsAnswer(list: AccountItemList, topic: AnswerTopic = 'top_items'): GeneratedAnswer {
  const name = list.customer.name;
  const also = list.also?.items.length ? list.also : null;
  if (list.items.length === 0 && !also) {
    const msg =
      topic === 'lapsed_items'
        ? nothingStoppedSaid(name)
        : list.between
          ? `I don't have any purchases by ${name} ${daysPhrase(list.between)}.`
          : `I don't have item figures for ${name}.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }
  const line = (label: string, factStr: string): string => `${label} - ${factStr}`;
  const factStr = (facts: AccountItemList['items'][number]['facts']): string => facts.map((f) => `${f.label} ${f.display}`).join(', ');
  const written = [
    `## ${name} - ${list.title}`,
    ...(list.items.length === 0 ? ['None.'] : list.items.map((it) => `- ${line(it.label, factStr(it.facts))}`)),
    // no number, since nothing counted what was held back
    ...(list.partial ? ['', 'There are more items than the ones listed here.'] : []),
    ...(also ? ['', `### Also ${also.title}`, ...also.items.map((it) => `- ${line(it.label, factStr(it.facts))}`)] : []),
    ...(also?.partial ? ['', 'There are more of these than the ones listed here.'] : []),
  ].join('\n');
  const shown = [...list.items, ...(also?.items ?? [])].map((it) => shownItem(it.label, it.code));
  const spokenNames = spokenItemNames(shown);
  // a count led with says what it counts, since "14 Aug 2026 at 500" was heard as dollars
  const lead = (facts: AccountItemList['items'][number]['facts']): string => {
    const first = facts[0];
    if (!first) return 'no sales';
    return first.label === 'Units' ? `${first.display} units` : first.display;
  };
  const say = heldBack(
    list.items.map((it, i) => `${spokenNames[i]} at ${lead(it.facts)}.`),
    'lines',
  );
  const alsoSaid = also ? ` Also ${also.title}, largest ${spokenNames[list.items.length]} at ${lead(also.items[0].facts)}.` : '';
  const factualClaims = [...list.items, ...(also?.items ?? [])].flatMap((it) =>
    it.facts.map((f) => `${it.label} ${f.label}: ${f.display}`),
  );
  const base: GeneratedAnswer = {
    spoken: `${name}. ${list.title}: ${list.items.length === 0 ? 'none.' : say.spoken}${alsoSaid}`,
    written,
    factualClaims,
    suggestedTalkingPoints: [],
    heldBack: say.held,
    spokenItems: [...spokenItems(shown), ...namedItemsSaid(list.namedItems ?? [])],
  };
  return compose(
    base,
    frame({ category: 'Revenue', topic, source: 'their own transaction data', hasFacts: true, incomplete: list.partial }),
  );
}
