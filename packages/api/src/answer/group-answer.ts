import {
  asksWhatTheySell,
  groupViewNoun,
  GROUP_SALES_PERIOD,
  MISSING_LINES_BASIS,
  MISSING_LINES_NOTE,
  isMarginView,
  withBasis,
  periodPhrase,
  daysPhrase,
} from '@nudge/shared';
import type {
  GeneratedAnswer,
  GroupPerformance,
  GroupPerformanceList,
  GroupView,
  ProductGroupList,
  MetricFact,
  MissingLinePick,
} from '@nudge/shared';
import { frame } from './framing';
import type { AnswerTopic } from './framing';
import { joinWords, compose } from './answer-layout';
import type { FactLike } from './figures-answer';

const SPOKEN_GROUPS = 4;
const GAPS_LISTED = 10;

const GROUP_VIEW_TITLE: Record<GroupView, string> = {
  size: 'their largest product groups',
  growth: 'where their growth is coming from',
  decline: 'product groups moving the wrong way',
  drift: 'where their product mix has moved',
  concentration: 'how concentrated their spend is',
  margin: 'what they earn by product group',
  margin_low: 'where they earn least',
  margin_high: 'where they earn most',
  margin_change: 'where their margin has fallen',
};

const GROWTH_SUMMARY_KEYS = new Set(['grown_count', 'grown_total', 'all_groups_change']);

function growthSummary(totals: readonly MetricFact[]): string | null {
  const at = (key: string): MetricFact | undefined => totals.find((f) => f.key === key);
  const count = at('grown_count');
  const grown = at('grown_total');
  const change = at('all_groups_change');
  if (!count || !grown || !change || typeof change.value !== 'number') return null;
  const groups = count.value === 1 ? 'product group grew' : 'product groups grew';
  const by = change.display.replace('-', '');
  return change.value < 0
    ? `${count.display} ${groups}, by ${grown.display} in all, while sales across all groups fell ${by} on last year, so the rises don't make up for the falls.`
    : `${count.display} ${groups}, by ${grown.display} in all, and sales across all groups rose ${by} on last year.`;
}

function fallBy(g: GroupPerformance): string {
  const change = g.facts.find((f) => f.key === 'group_change')?.display;
  return change ? `, down ${change.replace('-', '')}` : '';
}

function riseBy(g: GroupPerformance): string {
  const change = g.facts.find((f) => f.key === 'group_change')?.display;
  return change ? `, up ${change}` : '';
}

const GROUP_TOPIC: Record<GroupView, AnswerTopic> = {
  size: 'group_size',
  growth: 'group_growth',
  decline: 'group_decline',
  drift: 'group_drift',
  concentration: 'group_concentration',
  margin: 'group_margin',
  margin_low: 'group_margin_low',
  margin_high: 'group_margin',
  margin_change: 'group_margin_change',
};

function groupTopicFor(list: GroupPerformanceList): AnswerTopic {
  const one = list.groups.length === 1;
  if (!one) return GROUP_TOPIC[list.view];
  const fell = (list.groups[0].changeValue ?? 0) < 0;
  // drift carries no direction of its own, so one group takes the direction from its own figure
  if (list.view === 'drift') return fell ? 'group_decline' : 'group_growth';
  if (list.view === 'growth' && fell) return 'group_decline';
  return GROUP_TOPIC[list.view];
}

export function peerBasis(g: {
  peers?: { buyers: number; of: number; customerType: string } | null;
  model?: { display: string } | null;
}): string {
  const parts: string[] = [];
  if (g.peers)
    parts.push(
      // their count is every account of that type the business sells to, which one rep's book can be short of
      `bought by ${g.peers.buyers.toLocaleString('en-US')} of the ${g.peers.of.toLocaleString('en-US')} ${g.peers.customerType} accounts across the business`,
    );
  // their model figure is two years of sales at the peer share
  if (g.model) parts.push(`worth ${g.model.display} over two years at the ${g.peers?.customerType ?? 'same type of account'} share`);
  return parts.length > 0 ? ` - ${parts.join(', ')}` : '';
}

export function missingLinesAnswer(list: ProductGroupList, picks: readonly MissingLinePick[]): GeneratedAnswer | null {
  const byName = new Map(list.groups.map((g) => [g.name, g]));
  const chosen = picks.filter((p) => byName.get(p.group)?.buying === false);
  if (chosen.length === 0) return null;
  const name = list.customer.name;
  const type = list.customer.customerType ? ` (${list.customer.customerType})` : '';
  const data = chosen.map((p) => `- ${p.group}: they buy nothing in it${peerBasis(byName.get(p.group)!)}`);
  const written = [
    `## ${name}${type} - lines they buy nothing in that could fit`,
    '### From your own account data',
    `- Product groups bought: ${list.buyingCount} of ${list.potentialCount}`,
    ...data,
    '',
    '### General knowledge',
    ...chosen.map((p) => `- ${p.group}: ${p.general}`),
    '',
    '### My inference: why each could fit them',
    ...chosen.map((p) => `- ${p.group}: ${p.fit}`),
    '',
    MISSING_LINES_NOTE,
  ].join('\n');
  const spoken = `Of the lines ${name} buys nothing in, I'd look at ${joinWords(chosen.map((p) => p.group))}. What each is for and why it could fit them is on screen.`;
  return {
    spoken,
    written: withBasis(written, MISSING_LINES_BASIS),
    factualClaims: data.map((d) => d.slice(2)),
    suggestedTalkingPoints: chosen.map((p) => `${p.group}: ${p.fit}`),
  };
}

// the groups are what the account buys from the distributor, so a question about what it sells is told that and given the words that look it up
export function withWhatTheySell(answer: GeneratedAnswer, list: ProductGroupList, asked: string): GeneratedAnswer {
  if (list.filter === 'gap' || list.groups.length === 0 || !asksWhatTheySell(asked)) return answer;
  const line = `That's what ${list.customer.name} buys from you. If you meant what they sell themselves, say "look up what they sell" and I'll search for it.`;
  return { ...answer, spoken: `${answer.spoken} ${line}`, written: `${answer.written}\n\n${line}` };
}

export function productGroupsAnswer(list: ProductGroupList): GeneratedAnswer {
  const name = list.customer.name;
  const untyped = list.filter === 'gap' ? null : (list.untyped ?? null);
  if (list.groups.length === 0) {
    const msg =
      list.filter === 'gap'
        ? `${name} buys from every product group open to them.`
        : untyped
          ? `Product types aren't available for ${name}: none of their purchases has a product type in your data.`
          : `I don't have product groups for ${name}.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }

  const counts = [`Product groups bought: ${list.buyingCount}`, `Product groups available: ${list.potentialCount}`];
  // the target stays out, being a rounded copy of a figure the Revenue whispers quote exactly
  const line = (g: ProductGroupList['groups'][number]): string => (g.sales ? `${g.name} ${g.sales.display}` : `${g.name}${peerBasis(g)}`);

  // this column covers two years, matching their own rollups
  const over = list.groups.some((g) => g.sales) ? `, ${GROUP_SALES_PERIOD}` : '';
  const basis = list.groups.some((g) => !g.buying && (g.peers || g.model)) ? ', with who buys each over the last two years' : '';
  const heading =
    list.filter === 'gap'
      ? `${name} - product groups they buy nothing in${basis}`
      : list.filter === 'buying'
        ? `${name} - product groups they buy${over}`
        : `${name} - product groups${over}`;

  // a small account can lack a hundred groups worth a few dollars each, so only the largest gaps are listed
  const listedGaps = new Set(
    list.groups
      .filter((g) => !g.buying)
      .slice(0, GAPS_LISTED)
      .map((g) => g.name),
  );
  const rows = list.groups.filter((g) => g.buying || listedGaps.has(g.name));
  const written = [
    `## ${heading}`,
    `- ${counts[0]} of ${list.potentialCount}`,
    ...rows.map((g) => `- ${list.filter === 'all' && !g.buying ? 'Not buying: ' : ''}${line(g)}`),
    ...(rows.length < list.groups.length ? [`- The other groups they buy nothing in are smaller, so they aren't listed.`] : []),
    ...(untyped ? [`- Purchases with no product type in your data: ${untyped.display}`] : []),
  ].join('\n');

  const spokenGroups = list.filter === 'all' ? list.groups.filter((g) => g.buying) : list.groups;
  const names = spokenGroups.slice(0, SPOKEN_GROUPS).map((g) => g.name);
  const lead =
    list.filter === 'gap'
      ? `${name} buys nothing in ${joinWords(names)}.`
      : list.filter === 'all'
        ? `${name} buys ${joinWords(names)}.`
        : `${name}: ${joinWords(names)}.`;
  // "and N more" is arithmetic on a number nobody supplied, and the two counts already give the rep the scale
  const more =
    list.filter === 'all' && list.groups.length > spokenGroups.length
      ? ' The ones they buy nothing in are on screen.'
      : spokenGroups.length > names.length
        ? rows.length < list.groups.length
          ? ' Others too, and the largest are on screen.'
          : ' Others too, and they are all on screen.'
        : '';
  const scale = ` That's ${list.buyingCount} of ${list.potentialCount} product groups.${untyped ? ` ${untyped.display} of their buying has no product type in your data.` : ''}`;

  const base: GeneratedAnswer = {
    spoken: lead + more + scale,
    written,
    // group names are grounded data too so they travel as claims for the validator to allow
    factualClaims: [
      ...counts,
      ...rows.map((g) => `Product group: ${g.name}`),
      ...rows.filter((g) => g.sales).map((g) => `${g.name} ${g.sales!.display}`),
      ...(untyped ? [`Purchases with no product type in your data: ${untyped.display}`] : []),
    ],
    suggestedTalkingPoints: [],
  };
  return compose(
    base,
    frame({
      category: 'Revenue',
      topic: list.filter === 'gap' ? 'product_group_gaps' : 'product_groups',
      source: 'their own transaction data',
      hasFacts: true,
      incomplete: list.partial,
    }),
  );
}

// falls are capped apart from rises, so an empty side means nothing on that side reached the floor
function floorLine(list: GroupPerformanceList, rose: number, fell: number): { line: string; opens: boolean } | null {
  if (list.view !== 'drift' || list.group || !list.floorShare) return null;
  const floor = list.floorShare;
  const largest = list.largestMove ? list.groups.find((g) => g.name === list.largestMove?.name) : null;
  if (largest && list.largestMove) {
    const moved = (largest.changeValue ?? 0) < 0 ? fallBy(largest) : riseBy(largest);
    return {
      line: `No product group moved by ${floor} of their sales or more. The largest move was ${largest.name}${moved} (${list.largestMove.share}).`,
      opens: true,
    };
  }
  if (rose > 0 && fell === 0) return { line: `No product group fell by ${floor} of their sales or more.`, opens: false };
  if (fell > 0 && rose === 0) return { line: `No product group grew by ${floor} of their sales or more.`, opens: false };
  return null;
}

export function groupPerformanceAnswer(list: GroupPerformanceList): GeneratedAnswer {
  const name = list.customer.name;
  if (list.groups.length === 0) {
    const msg =
      // the rep named a group and the account has none by that name, which is a different finding from holding no breakdown at all
      list.group
        ? `I don't have ${list.group} as a product group for ${name}.`
        : // ahead of the empty check, since a margin answer with no rows is a rep who cannot see margin rather than an account with no groups
          isMarginView(list.view)
          ? `I don't have margin figures by product group for ${name}.`
          : list.groupCount === 0
            ? list.totals.some((f) => f.key === 'untyped_sales')
              ? `Product types aren't available for ${name}: none of their purchases has a product type in your data.`
              : list.between
                ? `I don't have any purchases by ${name} ${daysPhrase(list.between)}.`
                : `I don't have a product-group breakdown for ${name}.`
            : list.view === 'decline'
              ? `No product group at ${name} is down on last year.`
              : list.view === 'growth'
                ? `No product group at ${name} is up on last year.`
                : list.view === 'drift'
                  ? `Nothing has moved at ${name}: every product group is where it was last year.`
                  : `I don't have a product-group breakdown for ${name}.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }

  const totals = list.totals.map((f) => `${f.label}: ${f.display}`);
  const row = (g: GroupPerformanceList['groups'][number]): string =>
    `${g.name} - ${g.facts.map((f) => `${f.label} ${f.display}`).join(', ')}`;
  const summary = growthSummary(list.totals);
  const rose = list.groups.filter((g) => (g.changeValue ?? 0) > 0);
  const fell = list.groups.filter((g) => (g.changeValue ?? 0) < 0);
  const bothWays = list.view === 'drift' && !list.group && rose.length > 0 && fell.length > 0;
  const fellFirst = bothWays && (list.groups[0].changeValue ?? 0) < 0;
  const floorSaid = floorLine(list, rose.length, fell.length);
  const grewRows = ['', 'Grew most:', ...rose.map((g) => `- ${row(g)}`)];
  const fellRows = ['', 'Fell most:', ...fell.map((g) => `- ${row(g)}`)];
  const groupRows = bothWays
    ? fellFirst
      ? [...fellRows, ...grewRows]
      : [...grewRows, ...fellRows]
    : list.groups.map((g) => `- ${row(g)}`);
  const totalRows = list.totals.filter((f) => !summary || !GROWTH_SUMMARY_KEYS.has(f.key)).map((f) => `- ${f.label}: ${f.display}`);
  const written = [
    `## ${name} - ${list.group ?? GROUP_VIEW_TITLE[list.view]}, ${list.between ? daysPhrase(list.between) : periodPhrase(list.window, list.covers)}`,
    ...(summary && !list.group ? [summary, ''] : []),
    ...(floorSaid?.opens ? [floorSaid.line, ''] : []),
    ...(list.group ? [...groupRows, ...totalRows] : [...totalRows, ...groupRows]),
    ...(floorSaid && !floorSaid.opens ? ['', floorSaid.line] : []),
  ].join('\n');

  const lead = list.groups[0];
  const leadFact = (key: string): string | null => lead.facts.find((f) => f.key === key)?.display ?? null;
  const headline =
    list.view === 'concentration'
      ? (list.totals.find((f) => f.key === 'top_group_share')?.display ?? null)
      : list.view === 'size'
        ? leadFact('group_sales')
        : isMarginView(list.view)
          ? leadFact('group_margin')
          : leadFact('group_change');
  const drifted = list.view === 'drift' ? ((lead.changeValue ?? 0) < 0 ? 'is down' : 'is up') : null;
  const verb =
    list.view === 'growth' ? 'is up' : list.view === 'decline' ? 'is down' : isMarginView(list.view) ? 'earns' : (drifted ?? 'is');
  // the minus is carried by the verb once there is one
  const spokenHeadline = (verb === 'is down' || verb === 'is up') && headline ? headline.replace('-', '') : headline;
  const said = `${name}, ${list.group ? `${list.group}, ` : ''}${list.between ? daysPhrase(list.between) : periodPhrase(list.window)}`;
  const others = list.group
    ? []
    : list.view === 'size'
      ? list.groups
          .slice(1, SPOKEN_GROUPS)
          .map((g) => `${g.name} at ${g.facts.find((f) => f.key === 'group_sales')?.display ?? 'no sales'}`)
      : [];
  const untyped = list.totals.find((f) => f.key === 'untyped_sales');
  const untypedSaid =
    untyped && !list.group && (list.view === 'size' || list.view === 'concentration')
      ? ` ${untyped.display} of their buying has no product type in your data.`
      : '';
  const spoken =
    (list.view === 'concentration'
      ? `${said}. ${headline ?? 'Most of their spend'} of their sales sits in ${lead.name}.`
      : floorSaid?.opens
        ? `${said}. ${floorSaid.line}`
        : `${said}.${summary && !list.group ? ` ${summary}` : ''} ${lead.name} ${verb}${spokenHeadline ? ` ${spokenHeadline}` : ''}.${others.length > 0 ? ` Then ${joinWords(others)}.` : ''}${bothWays ? (fellFirst ? ` The largest rise is ${rose[0].name}${riseBy(rose[0])}.` : ` The largest fall is ${fell[0].name}${fallBy(fell[0])}.`) : ''}${floorSaid ? ` ${floorSaid.line}` : ''}`) +
    untypedSaid;

  // the spoken form is re-voiced by the model off these, not read out, so a direction that lives only in the sentence never reaches the rep
  const claim = (g: GroupPerformanceList['groups'][number], f: FactLike & { key: string }): string => {
    // a claim like "WIRE Change on last year" is read back as "WIRE, with WIRE Change on last year"
    const moved = list.view === 'drift' || list.view === 'growth' || list.view === 'decline';
    if (!moved || f.key !== 'group_change') return `${g.name} ${f.label}: ${f.display}`;
    const fell = (g.changeValue ?? 0) < 0;
    return `${g.name} is ${fell ? 'down' : 'up'} ${f.display.replace('-', '')} on last year`;
  };
  const base: GeneratedAnswer = {
    spoken,
    written,
    factualClaims: [
      ...totals,
      `Product groups: ${list.groupCount}`,
      // the count the capped notice names, served as well or saying it trips the check on figures no tool served
      ...(list.inView !== undefined && list.inView !== list.groupCount ? [`${list.inView} ${groupViewNoun(list.view)}`] : []),
      ...list.groups.flatMap((g) => [`Product group: ${g.name}`, ...g.facts.map((f) => claim(g, f))]),
      ...(floorSaid ? [floorSaid.line] : []),
    ],
    suggestedTalkingPoints: [],
  };
  return compose(
    base,
    frame({
      category: 'Revenue',
      topic: groupTopicFor(list),
      source: 'their own transaction data',
      hasFacts: true,
      incomplete: list.partial,
    }),
  );
}
