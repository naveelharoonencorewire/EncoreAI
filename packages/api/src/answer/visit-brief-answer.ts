import {
  BIGGEST_ISSUE,
  BRIEF_QUESTIONS_NOTE,
  BRIEF_TITLES,
  describeJob,
  isAnswerChart,
  namedJobLead,
  playbookFor,
  shownCustomerType,
  stillToFindOut,
  TO_FIND_OUT_HEADING,
  withSources,
} from '@nudge/shared';
import type {
  AccountItemList,
  AccountMetrics,
  AccountScorecard,
  AnswerChart,
  BriefSection,
  CustomerRef,
  GeneratedAnswer,
  GroupPerformanceList,
  IncentiveFindings,
  IncumbentFindings,
  JobFacts,
  MetricFact,
  ProductGroupList,
  RevenueSummary,
  SavingRange,
  SavingSource,
  SourceLink,
  VisitBrief,
  WhisperBundle,
} from '@nudge/shared';
import { metricDisplay } from '../data/metric-format';
import { groupsChart, salesSeriesChart } from './answer-charts';
import { biggestIssue } from './scorecard-answer';
import { caseLines, incentivePaybackLines, moneyCase, noSavingLine, paybackSaid } from './money-case';
import { incentiveLines, incentivesSpoken, noIncentivesLine } from './incentives';
import { distributorLines, incumbentLines, incumbentSpoken, noIncumbentLine } from './incumbent';

// what each section of the brief is read from, any of them null where its read failed or was not permitted
export interface BriefReads {
  customer: CustomerRef;
  card: AccountScorecard | null;
  quarters: AccountMetrics | null;
  grew: GroupPerformanceList | null;
  fell: GroupPerformanceList | null;
  gaps: ProductGroupList | null;
  opportunity: AccountMetrics | null;
  lapsed: AccountItemList | null;
  // the whispers the briefing before a call would give, largest gross profit first
  whispers?: WhisperBundle | null;
  job: JobFacts | null;
  // the saving worked out from the source the rep chose, or the source that gave nothing back
  savingRange?: SavingRange | null;
  savingMissed?: SavingSource | null;
  // the programs looked up for the job's ZIP when the rep asked for them
  incentives?: IncentiveFindings | null;
  // the ZIP whose incentive search gave nothing back
  incentivesMissed?: string | null;
  // the comparison with the maker the customer is on today, searched once the rep named it
  incumbent?: IncumbentFindings | null;
  // the maker whose search gave nothing back
  incumbentMissed?: string | null;
  // the items bought over two years and the published benchmark for the type, read for the strip and its line
  breadth?: RevenueSummary | null;
}

const PER_LIST = 3;

const unsigned = (display: string): string => display.replace(/^[-+]/, '');

function factOf(facts: readonly MetricFact[] | undefined, key: string): MetricFact | undefined {
  return (facts ?? []).find((f) => f.key === key && f.display.trim() !== '');
}

function accountLines(card: AccountScorecard | null): string[] {
  if (!card) return [];
  const f = (key: string) => factOf(card.facts, key);
  const lines: string[] = [];
  const sales = f('sales_this_year');
  const before = f('sales_previous_year');
  const pct = f('yoy_sales_change_pct');
  if (sales) {
    const moved = pct && pct.value !== null && pct.value !== 0 ? `, ${pct.value < 0 ? 'down' : 'up'} ${unsigned(pct.display)}` : '';
    const was = before ? `${moved ? ' from' : ', against'} ${before.display} the 12 months before` : '';
    lines.push(`Sales in the last 12 months: ${sales.display}${moved}${was}`);
  }
  const pairs: [string, string, string][] = [
    ['gross_margin_pct', 'previous_gross_margin_pct', 'Gross margin'],
    ['total_orders', 'previous_total_orders', 'Orders'],
    ['average_order_value', 'previous_average_order_value', 'Average order value'],
  ];
  for (const [now, was, label] of pairs) {
    const a = f(now);
    const b = f(was);
    if (a) lines.push(`${label} in the last 12 months: ${a.display}${b ? `, against ${b.display} the 12 months before` : ''}`);
  }
  const groups = f('product_groups_purchased');
  if (groups) lines.push(`Product groups bought: ${groups.display}`);
  if (card.topGroup)
    lines.push(`Largest product group: ${card.topGroup.name}${card.topGroup.sales ? `, ${card.topGroup.sales.display}` : ''}`);
  return lines;
}

function movedLines(list: GroupPerformanceList | null, grew: boolean): string[] {
  if (!list) return [];
  return list.groups
    .filter((g) => (g.changeValue ?? 0) !== 0 && (grew ? (g.changeValue ?? 0) > 0 : (g.changeValue ?? 0) < 0))
    .slice(0, PER_LIST)
    .flatMap((g) => {
      const change = factOf(g.facts, 'group_change');
      if (!change) return [];
      const pct = factOf(g.facts, 'group_change_pct');
      return [`${g.name} ${grew ? 'grew' : 'fell'} by ${unsigned(change.display)} on last year${pct ? ` (${pct.display})` : ''}`];
    });
}

// their sales performance statement repeats the account section's first line, so the next whisper takes its place
const SALES_STATEMENT = 701;

// the briefing's top whispers in their own words, each a line their engine wrote with its figures, so none is reworded here
function whisperLines(bundle: WhisperBundle | null | undefined): string[] {
  if (!bundle) return [];
  return bundle.whispers
    .filter((w) => w.channelId !== SALES_STATEMENT)
    .map((w) => w.text.trim())
    .filter((t) => t.length > 0)
    .slice(0, PER_LIST);
}

function lapsedLines(list: AccountItemList | null): string[] {
  if (!list) return [];
  return list.items.slice(0, PER_LIST).map((item) => {
    const last = factOf(item.facts, 'item_last_bought');
    const worth = factOf(item.facts, 'item_was_worth');
    return `Stopped buying ${item.label}${last ? `, last bought ${last.display}` : ''}${worth ? `, ${worth.display} before they stopped` : ''}`;
  });
}

// the realistic figure is left off, since it can exceed the gap it sits beside and what it measures is not yet known
function opportunityLine(group: AccountMetrics | null): string[] {
  const total = factOf(group?.facts, 'opportunity_total');
  if (!total) return [];
  const lines = factOf(group?.facts, 'opportunity_lines');
  const across = lines ? ` across ${lines.display} product line${lines.value === 1 ? '' : 's'}` : '';
  return [`Open opportunity${across}: ${total.display}`];
}

function gapLines(list: ProductGroupList | null): string[] {
  if (!list) return [];
  return list.groups
    .filter((g) => !g.buying)
    .slice(0, PER_LIST)
    .map((g) =>
      g.peers
        ? `${g.name}: they buy none, while ${g.peers.buyers.toLocaleString('en-US')} of the ${g.peers.of.toLocaleString('en-US')} ${g.peers.customerType} accounts across the business do`
        : `${g.name}: they buy none`,
    );
}

export interface Lead {
  name: string;
  // the sentence a recommendation opens with when no install is named, with no figure in it (D-284)
  opening: string;
  // what to lead with and why, then the caveat, each written from the figure that chose it
  pick: string;
  why: string;
  caveat: string;
  spoken: string;
  // the pick said after the install the rep named
  spokenThen: string;
}

function gapLead(g: ProductGroupList['groups'][number], most: boolean): Lead {
  const peers = g.peers!;
  const worth = g.model ? `, worth ${g.model.display} over two years at the ${peers.customerType} share` : '';
  const counted = `${peers.buyers.toLocaleString('en-US')} of the ${peers.of.toLocaleString('en-US')}`;
  const unknown = `their data can't show whether they buy ${g.name} from someone else, so ask who supplies it now`;
  return {
    name: g.name,
    opening: most
      ? `Lead with ${g.name}: they buy none, though most accounts of their type do.`
      : `Lead with ${g.name}, a line they buy none of yet.`,
    pick: `Lead with ${g.name}: they buy none of it`,
    why: most
      ? `Why: most ${peers.customerType} accounts buy it, ${counted} across the business${worth}`
      : `Why: ${counted} ${peers.customerType} accounts across the business buy it${worth}`,
    caveat: most ? `Caveat: ${unknown}` : `Caveat: fewer than half of the ${peers.customerType} accounts buy it, and ${unknown}`,
    spoken: most
      ? `I'd lead with ${g.name}: they buy none, though most accounts of their type do.`
      : `I'd lead with ${g.name}, a line they buy none of yet.`,
    spokenThen: most
      ? `then ${g.name}, which most accounts of their type buy and they don't`
      : `then ${g.name}, a line they buy none of yet`,
  };
}

function movedLead(g: GroupPerformanceList['groups'][number], grew: boolean): Lead | null {
  const change = factOf(g.facts, 'group_change');
  if (!change) return null;
  const pct = factOf(g.facts, 'group_change_pct');
  const by = `${grew ? 'grew' : 'fell'} by ${unsigned(change.display)} on last year${pct ? ` (${pct.display})` : ''}, more than any other product group`;
  return grew
    ? {
        name: g.name,
        opening: `Lead with ${g.name}, where they're already buying more.`,
        pick: `Lead with ${g.name}, where they're already buying more`,
        why: `Why: it ${by}`,
        caveat: "Caveat: one large job can make a line grow, so ask what's behind it before counting on more",
        spoken: `I'd lead with ${g.name}, where they're buying more.`,
        spokenThen: `then ${g.name}, where they're buying more`,
      }
    : {
        name: g.name,
        opening: `Lead with ${g.name}, to win back what fell away.`,
        pick: `Lead with ${g.name}, to win back what fell away`,
        why: `Why: it ${by}`,
        caveat:
          "Caveat: their data can't show why it fell, whether a job ended, work slowed or a competitor took it, so ask before offering a price",
        spoken: `I'd lead with winning back ${g.name}.`,
        spokenThen: `then winning back ${g.name}`,
      };
}

// a line section 3 shows that most of their type buy, then the largest fall, then another shown line, then the largest growth
export function leadPick(r: Pick<BriefReads, 'gaps' | 'fell' | 'grew'>): Lead | null {
  const listed = (r.gaps?.groups ?? [])
    .filter((g) => !g.buying)
    .slice(0, PER_LIST)
    .filter((g) => g.peers);
  const most = listed.find((g) => g.peers!.buyers * 2 > g.peers!.of);
  if (most) return gapLead(most, true);
  const fell = (r.fell?.groups ?? []).find((g) => (g.changeValue ?? 0) < 0);
  const back = fell ? movedLead(fell, false) : null;
  if (back) return back;
  if (listed[0]) return gapLead(listed[0], false);
  const grew = (r.grew?.groups ?? []).find((g) => (g.changeValue ?? 0) > 0);
  return grew ? movedLead(grew, true) : null;
}

// an install the rep named leads, and the pick from the figures follows as a second line (D-282)
function leadLines(job: string | null, lead: Lead | null, angle: string[]): string[] {
  if (!job) return lead ? [lead.pick, lead.why, ...angle, lead.caveat] : [];
  const then = lead
    ? [`From their figures, raise ${lead.name} next${lead.pick.slice(`Lead with ${lead.name}`.length)}`, lead.why, lead.caveat]
    : [];
  return [`Lead with ${job}`, ...angle, ...then];
}

function leadSaid(job: string | null, lead: Lead | null): string | null {
  if (!job) return lead?.spoken ?? null;
  return `I'd lead with ${job}${lead ? `, ${lead.spokenThen}` : ''}.`;
}

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

// the playbook's angle, then the priorities the rep has named, which are the rep's words and never a guess about the account
function angleLine(angle: string | null, priorities: readonly string[]): string[] {
  const n = priorities.length;
  const said =
    n > 0
      ? `you've said ${[priorities.slice(0, -1).join(', '), priorities.at(-1)].filter(Boolean).join(' and ')} ${n === 1 ? 'matters' : 'matter'} to them, so lead on ${n === 1 ? 'that' : 'those'}`
      : '';
  if (!angle && !said) return [];
  return [`Angle: ${[angle, said ? `${capital(said)}.` : ''].filter(Boolean).join(' ')}`];
}

const SALES_BEFORE = '12 months before';
const SALES_NOW = 'Last 12 months';
const EVERYTHING_ELSE = 'Everything else';
const NO_PRODUCT_TYPE = 'No product type';
const ROUNDING = 'Rounding';

const signed = (value: number, display: string): string => (value > 0 && !display.startsWith('+') ? `+${display}` : display);

function otherGroups(
  way: { groups: number; change: number },
  shown: readonly { value: number }[],
  verb: 'grew' | 'fell',
): { label: string; value: number; display: string } | null {
  const groups = way.groups - shown.length;
  const value = way.change - shown.reduce((s, p) => s + p.value, 0);
  if (groups <= 0 || Math.round(value) === 0) return null;
  return {
    label: `Other ${groups} ${groups === 1 ? 'group' : 'groups'} that ${verb}`,
    value,
    display: signed(value, metricDisplay('money', value)),
  };
}

// section 1's two sales figures bridged by the groups that grew or fell, with the remainder worked out here so both ends match section 1
function salesBridge(r: BriefReads): AnswerChart | undefined {
  const start = factOf(r.card?.facts, 'sales_previous_year');
  const end = factOf(r.card?.facts, 'sales_this_year');
  const list = r.grew ?? r.fell;
  if (!start || !end || start.value === null || end.value === null || !list) return undefined;
  const moved = [
    ...(r.grew?.groups ?? []).filter((g) => (g.changeValue ?? 0) > 0),
    ...(r.fell?.groups ?? []).filter((g) => (g.changeValue ?? 0) < 0),
  ].flatMap((g) => {
    const change = factOf(g.facts, 'group_change');
    return change && change.value !== null && change.value !== 0
      ? [{ label: g.name, value: change.value, display: signed(change.value, change.display) }]
      : [];
  });
  if (moved.length === 0) return undefined;
  // an account buying in hundreds of groups moves mostly outside the ten named, so the rest of the groups each way are steps of their own
  const movement = r.grew?.movement ?? r.fell?.movement;
  const others = movement
    ? [
        otherGroups(
          movement.rose,
          moved.filter((p) => p.value > 0),
          'grew',
        ),
        otherGroups(
          movement.fell,
          moved.filter((p) => p.value < 0),
          'fell',
        ),
        Math.round(movement.untyped) === 0
          ? null
          : {
              label: NO_PRODUCT_TYPE,
              value: movement.untyped,
              display: signed(movement.untyped, metricDisplay('money', movement.untyped)),
            },
      ].flatMap((p) => (p ? [p] : []))
    : [];
  // the group table and the sales rollup are separate tables, so the remainder also carries any difference between them
  const left = end.value - start.value - [...moved, ...others].reduce((sum, p) => sum + p.value, 0);
  // each step and both totals are whole dollars, so a remainder within half a dollar of each is rounding, which goes into the last step the split added
  const rounding = Math.abs(left) <= 0.5 * (moved.length + others.length + 2);
  const last = others.at(-1);
  const folded = rounding && last !== undefined;
  if (folded)
    others[others.length - 1] = {
      ...last,
      value: last.value + left,
      display: signed(last.value + left, metricDisplay('money', last.value + left)),
    };
  const named = [...moved, ...others];
  const rest = folded ? 0 : left;
  const steps =
    Math.round(rest) === 0
      ? named
      : [...named, { label: rounding ? ROUNDING : EVERYTHING_ELSE, value: rest, display: signed(rest, metricDisplay('money', rest)) }];
  const chart: AnswerChart = {
    kind: 'waterfall',
    title: `${r.customer.name} · from last year's sales to this year's`,
    measure: 'Sales',
    unit: 'money',
    period: 'The 12 months before to the last 12 months',
    source: 'Their own transaction data',
    asOf: list.asOf,
    partial: Boolean(r.grew?.partial || r.fell?.partial),
    points: [
      { label: SALES_BEFORE, value: start.value, display: start.display },
      ...steps,
      { label: SALES_NOW, value: end.value, display: end.display },
    ],
    ...(steps.some((p) => p.label === EVERYTHING_ELSE)
      ? {
          note: movement
            ? `${EVERYTHING_ELSE} is the difference between the product group figures and the account's sales total.`
            : `${EVERYTHING_ELSE} is the product groups not shown, purchases with no product group, and any difference between the product group figures and the account's sales total.`,
        }
      : {}),
  };
  return isAnswerChart(chart) ? chart : undefined;
}

// the account's own count against the published benchmark for its type, never one peer's figure
function itemsBought(r: BriefReads): { own: MetricFact; typical?: MetricFact; strong?: MetricFact } | null {
  const facts = r.breadth?.facts;
  const own = factOf(facts, 'num_items_purchased') ?? factOf(facts, 'distinct_items_bought');
  const typical = factOf(facts, 'peer_average_items');
  const strong = factOf(facts, 'peer_good_items');
  if (!own || own.value === null || (!typical && !strong)) return null;
  return { own, typical, strong };
}

function itemsLine(r: BriefReads): string[] {
  const b = itemsBought(r);
  if (!b) return [];
  const against = [
    b.typical ? `${b.typical.display} for a typical account of their type` : '',
    b.strong ? `${b.strong.display} for a strong ${b.typical ? 'one' : 'account of their type'}` : '',
  ]
    .filter(Boolean)
    .join(' and ');
  return [`Items bought over the last two years: ${b.own.display}, against ${against}`];
}

function itemsStrip(r: BriefReads): AnswerChart | undefined {
  const b = itemsBought(r);
  if (!b || !r.breadth) return undefined;
  const name = r.customer.name;
  const benchmark = (label: string, f: MetricFact | undefined) =>
    f && f.value !== null ? [{ label, value: f.value, display: f.display }] : [];
  const chart: AnswerChart = {
    kind: 'strip',
    title: `${name} · items bought against their type`,
    measure: 'Different items bought',
    unit: 'count',
    period: 'Last two years',
    source: 'Their own transaction data, beside the published benchmark for their customer type',
    asOf: r.breadth.asOf,
    partial: r.breadth.partial,
    points: [
      { label: name, value: b.own.value!, display: b.own.display },
      ...benchmark('Typical for their type', b.typical),
      ...benchmark('Strong for their type', b.strong),
    ],
    highlight: name,
  };
  return isAnswerChart(chart) ? chart : undefined;
}

// the groups that grew and fell side by side, used where the scorecard's two sales figures are missing and the bridge can't be drawn
function changedChart(r: BriefReads): AnswerChart | undefined {
  const up = (r.grew?.groups ?? []).filter((g) => (g.changeValue ?? 0) > 0).slice(0, PER_LIST);
  const down = (r.fell?.groups ?? []).filter((g) => (g.changeValue ?? 0) < 0).slice(0, PER_LIST);
  const base = r.grew ?? r.fell;
  if (!base || up.length + down.length < 2) return undefined;
  const chart = groupsChart({ ...base, view: 'drift', groups: [...up, ...down], partial: false });
  return chart ? { ...chart, title: `${r.customer.name} · what grew and what fell` } : undefined;
}

function gapChart(r: BriefReads): AnswerChart | undefined {
  const shown = (r.gaps?.groups ?? []).filter((g) => !g.buying && g.peers).slice(0, PER_LIST);
  const type = shown[0]?.peers?.customerType;
  if (!r.gaps || !type || shown.some((g) => g.peers?.customerType !== type)) return undefined;
  const chart = {
    kind: 'bar' as const,
    title: `${r.customer.name} · lines they don't buy`,
    measure: `${type.charAt(0).toUpperCase()}${type.slice(1)} accounts buying it`,
    unit: 'count' as const,
    period: 'Last 24 months',
    source: 'Their own transaction data',
    asOf: r.gaps.asOf,
    partial: r.gaps.partial,
    points: shown.map((g) => ({ label: g.name, value: g.peers!.buyers, display: g.peers!.buyers.toLocaleString('en-US') })),
  };
  return isAnswerChart(chart) ? chart : undefined;
}

function section(id: BriefSection['id'], lines: string[], charts: Array<AnswerChart | undefined> = []): BriefSection[] {
  if (lines.length === 0) return [];
  const shown = charts.filter((c): c is AnswerChart => c !== undefined);
  return [{ id, title: BRIEF_TITLES[id], lines, ...(shown.length > 0 ? { charts: shown } : {}) }];
}

export interface BriefFrame {
  sections: BriefSection[];
  header: string[];
  playbook: VisitBrief['playbook'];
  job: string | null;
  toFindOut: string[];
  // the lead and the payback as the short spoken version says them
  leadSpoken: string | null;
  paybackSpoken: string | null;
  incentivesSpoken: string | null;
  incumbentSpoken: string | null;
  // the pages a published saving and the incentives were read from, listed after the brief where the chat shows links
  sources: SourceLink[];
}

// everything on the brief but the questions, which are written from it
export function briefFrame(r: BriefReads): BriefFrame {
  const quarters = r.quarters ? salesSeriesChart(r.quarters, true) : undefined;
  const spark: AnswerChart | undefined = quarters ? { ...quarters, kind: 'sparkline' } : undefined;
  const book = playbookFor(r.customer.customerType, r.job?.vertical ?? null);
  const lead = leadPick(r);
  const named = namedJobLead(r.job);
  const money = moneyCase(r.job, r.savingRange);
  const missed = r.savingMissed && !money?.saving ? [noSavingLine(r.savingMissed)] : [];
  const sections = [
    ...section('account', [...accountLines(r.card), ...itemsLine(r)], [spark, itemsStrip(r)]),
    ...section(
      'changed',
      [...whisperLines(r.whispers), ...movedLines(r.grew, true), ...movedLines(r.fell, false), ...lapsedLines(r.lapsed)],
      [salesBridge(r) ?? changedChart(r)],
    ),
    ...section('money', [...opportunityLine(r.opportunity), ...gapLines(r.gaps)], [gapChart(r)]),
    ...section('lead', leadLines(named, lead, angleLine(book?.angle ?? null, r.job?.priorities ?? []))),
    ...section('case', [...caseLines(money), ...incentivePaybackLines(money, r.incentives?.programs ?? [], r.job), ...missed]),
    ...section('incentives', r.incentivesMissed ? [noIncentivesLine(r.incentivesMissed)] : incentiveLines(r.incentives)),
    ...section('incumbent', [
      ...(r.incumbentMissed ? [noIncumbentLine(r.incumbentMissed)] : incumbentLines(r.incumbent, r.job)),
      ...distributorLines(r.job),
    ]),
  ];
  const type = shownCustomerType(r.customer.customerType);
  const job = describeJob(r.job);
  const header = [
    ...(type ? [`Customer type: ${type}.`] : []),
    ...(book ? [`Selling angle: ${book.label}${book.provisional ? ' (a first guess for this type, still to confirm)' : ''}.`] : []),
    ...(job ? [`What I know about the job: ${job}.`] : []),
  ];
  return {
    sections,
    header,
    playbook: book ? { label: book.label, provisional: Boolean(book.provisional) } : null,
    job,
    toFindOut: stillToFindOut(r.job),
    leadSpoken: leadSaid(named, lead),
    paybackSpoken: paybackSaid(money),
    incentivesSpoken: incentivesSpoken(r.incentives, r.incentivesMissed ?? null),
    incumbentSpoken: incumbentSpoken(r.incumbent, r.job, r.incumbentMissed ?? null),
    sources: [
      ...(money?.saving?.kind === 'estimate' ? (money.saving.sources ?? []) : []),
      ...(r.incentives?.sources ?? []),
      ...(r.incumbent?.sources ?? []),
    ],
  };
}

// the lines the question writer is given, the account's largest problem first so the first question rests on it
export function briefFacts(r: BriefReads, frame: BriefFrame): string[] {
  const issue = r.card ? biggestIssue(r.card) : null;
  const book = playbookFor(r.customer.customerType, r.job?.vertical ?? null);
  return [
    ...(issue ? [`${BIGGEST_ISSUE}: ${issue}`] : []),
    ...frame.sections.flatMap((s) => s.lines),
    ...(book ? [`What a ${book.label} tends to care about: ${book.priorities.slice(0, 5).join(', ')}`] : []),
    ...(frame.job ? [`What the rep has said about the job: ${frame.job}`] : []),
  ];
}

function bullets(lines: readonly string[]): string[] {
  return lines.map((l) => `- ${l}`);
}

function spokenBrief(r: BriefReads, frame: BriefFrame, questions: readonly string[]): string {
  const name = r.customer.name;
  const parts = [`Here's your brief for ${name}.`];
  const sales = factOf(r.card?.facts, 'sales_this_year');
  const pct = factOf(r.card?.facts, 'yoy_sales_change_pct');
  if (sales) {
    const moved =
      pct && pct.value !== null && pct.value !== 0 ? `, ${pct.value < 0 ? 'down' : 'up'} ${unsigned(pct.display)} on the year before` : '';
    parts.push(`Sales over the last 12 months are ${sales.display}${moved}.`);
  }
  const up = r.grew?.groups.find((g) => (g.changeValue ?? 0) > 0)?.name;
  const down = r.fell?.groups.find((g) => (g.changeValue ?? 0) < 0)?.name;
  if (up && down) parts.push(`${up} grew the most and ${down} fell the most.`);
  else if (up) parts.push(`${up} grew the most.`);
  else if (down) parts.push(`${down} fell the most.`);
  if (frame.leadSpoken) parts.push(frame.leadSpoken);
  if (frame.paybackSpoken) parts.push(frame.paybackSpoken);
  if (frame.incentivesSpoken) parts.push(frame.incentivesSpoken);
  if (frame.incumbentSpoken) parts.push(frame.incumbentSpoken);
  if (questions[0]) parts.push(`One thing to ask: ${questions[0]}`);
  parts.push('The full brief is on screen.');
  return parts.join(' ');
}

export function visitBriefAnswer(
  r: BriefReads,
  frame: BriefFrame,
  questions: readonly string[],
  asOf: string,
  partial: boolean,
): GeneratedAnswer {
  const sections = [...frame.sections, ...section('ask', [...questions])];
  const brief: VisitBrief = {
    account: r.customer.name,
    custId: r.customer.custId,
    customerType: shownCustomerType(r.customer.customerType),
    playbook: frame.playbook,
    job: frame.job,
    header: frame.header,
    sections,
    toFindOut: frame.toFindOut,
    asOf,
    partial,
  };
  const page = [
    `## ${r.customer.name} - visit brief`,
    ...frame.header,
    '',
    ...sections.flatMap((s) => [`### ${s.title}`, ...bullets(s.lines), '']),
    ...(frame.toFindOut.length > 0 ? [`### ${TO_FIND_OUT_HEADING}`, ...bullets(frame.toFindOut), ''] : []),
    ...(questions.length > 0 ? [BRIEF_QUESTIONS_NOTE] : []),
  ]
    .join('\n')
    .trim();
  const written = withSources(page, frame.sources);
  const claims = [...frame.header, ...frame.sections.flatMap((s) => s.lines)];
  return {
    spoken: spokenBrief(r, frame, questions),
    written,
    factualClaims: claims,
    suggestedTalkingPoints: [...questions],
    brief,
  };
}
