import {
  type QuoteOrder,
  feedPageLine,
  PORTFOLIO_TITLE,
  PORTFOLIO_ROW_NOUN,
  CALL_FIRST_NOTE,
  CALL_FIRST_NOTE_QUOTES,
  OPEN_QUOTES_NOTE,
  planGoalAim,
  WEEK_PLAN_NOTE,
  WEEK_PLAN_MORE,
  GROWTH_NOTE,
  portfolioRowsAreAccounts,
} from '@nudge/shared';
import type { GeneratedAnswer, PortfolioEntry, PortfolioResult, PortfolioView, SpokenItem } from '@nudge/shared';
import { frame } from './framing';
import type { AnswerTopic } from './framing';
import { joinWords, compose } from './answer-layout';
import { spokenItems, whisperItems } from './speakable';

const PORTFOLIO_TOPIC: Record<PortfolioView, AnswerTopic> = {
  declines: 'book_declines',
  opportunity: 'book_opportunity',
  type_mix: 'book_type_mix',
  group_leaders: 'book_group_leaders',
  group_items: 'book_group_items',
  assignments: 'book_assignments',
  largest: 'book_largest',
  largest_gp: 'book_largest_gp',
  smallest: 'book_smallest',
  top_items: 'book_top_items',
  stopped: 'book_stopped',
  returns: 'book_returns',
  margin_down: 'book_margin_down',
  group_gap: 'book_group_gap',
  orders_up_sales_down: 'book_orders_up_sales_down',
  one_order: 'book_one_order',
  group_stopped: 'book_group_stopped',
  call_first: 'book_call_first',
  open_quotes: 'book_open_quotes',
  sales_between: 'book_sales_between',
  growth: 'book_growth',
  group_opportunity: 'book_group_opportunity',
  week_plan: 'book_week_plan',
};

function fromOrOn(span: string): string {
  // a counted span names itself first, "the last 90 days, 2 April 2025 to 30 June 2025", and takes "in" before it
  if (/^the /.test(span)) return `in ${span}`;
  return /^\d/.test(span) && !span.includes(' to ') ? `on ${span}` : `from ${span}`;
}

function spanTitle(result: PortfolioResult, span: string): string {
  const when = fromOrOn(span);
  switch (result.view) {
    case 'stopped':
      return `accounts with no sales ${when}`;
    case 'one_order':
      return `accounts with exactly one order ${when}`;
    case 'declines':
      return `accounts falling the most ${when}, against the same days a year before`;
    case 'sales_between':
      return `accounts with sales ${result.amounts ?? 'in that range'} ${when}`;
    default:
      return `your largest accounts by sales ${when}`;
  }
}

function emptyPortfolio(result: PortfolioResult): string {
  const unknownGroup = "I don't know which product group you mean.";
  const across = `your ${result.accountsConsidered} accounts`;
  if (result.window) return `None of ${across} bought anything in ${result.window}.`;
  if (result.span) {
    const when = fromOrOn(result.span);
    if (result.view === 'stopped') return `Every account you hold bought something ${when}.`;
    if (result.view === 'one_order') return `None of ${across} placed exactly one order ${when}.`;
    if (result.view === 'sales_between') return `None of ${across} had sales ${result.amounts ?? 'in that range'} ${when}.`;
    return `None of ${across} bought anything ${when}.`;
  }
  switch (result.view) {
    case 'declines':
      return `None of ${across} is down year on year.`;
    case 'opportunity':
      return `I don't have opportunity figures across ${across}.`;
    case 'assignments':
    case 'largest':
      return `I don't have figures for any of ${across}.`;
    case 'largest_gp':
      return `I don't have gross profit figures for any of ${across}.`;
    case 'smallest':
      return `None of ${across} has sales in the last 12 months.`;
    case 'group_leaders':
      return result.group ? `None of your accounts bought ${result.group.name} last year.` : unknownGroup;
    case 'group_items':
      return result.group ? `None of your accounts bought anything in ${result.group.name} last year.` : unknownGroup;
    case 'top_items':
      return `I don't have item figures across ${across}.`;
    case 'stopped':
      return 'Every account you hold has bought something in the last 12 months.';
    case 'returns':
      return `I don't have any returns recorded against ${across} in the last 12 months.`;
    case 'margin_down':
      return `None of ${across} is selling more than a year ago at a lower margin.`;
    case 'orders_up_sales_down':
      return `None of ${across} is selling less than the year before on more orders.`;
    case 'one_order':
      return `None of ${across} placed exactly one order in the last 24 months.`;
    case 'open_quotes':
      return `Your data holds no open quotes against ${across}.`;
    case 'growth':
      return result.customerType
        ? `None of your ${result.customerType} accounts sold more in the last 12 months than the year before.`
        : `None of ${across} sold more in the last 12 months than the year before.`;
    case 'group_gap':
      return result.group && result.without
        ? `Every account of yours buying ${result.group.name} buys ${result.without.name} too.`
        : unknownGroup;
    case 'group_opportunity':
      // matched is left empty when the word reaches none of their groups, which is not the same as no account having room in one
      return result.matched == null
        ? `I can't find ${result.groupSaid ?? 'that'} among the product groups their opportunities are filed under.`
        : `None of ${across} shows an opportunity in ${result.groupSaid ?? 'that group'}.`;
    case 'week_plan':
      return result.matched == null
        ? "Your login doesn't carry those whispers, so I can't plan from them."
        : `None of ${across} has a whisper to ${planGoalAim(result.planGoal)} with a figure behind it.`;
    default:
      return "I don't have customer types against your accounts.";
  }
}

function portfolioTable(result: PortfolioResult): string[] {
  const labels: string[] = [];
  for (const e of result.entries) for (const f of e.facts) if (!labels.includes(f.label)) labels.push(f.label);
  const cell = (e: PortfolioEntry, label: string): string => e.facts.find((f) => f.label === label)?.display ?? '';
  return [
    `| Rank | ${PORTFOLIO_ROW_NOUN[result.view] === 'accounts' ? 'Account' : 'Name'} | ${labels.join(' | ')} |`,
    `|---|---|${labels.map(() => '---').join('|')}|`,
    ...result.entries.map((e, i) => `| ${result.startAt + i} | ${withNumber(e)} | ${labels.map((l) => cell(e, l)).join(' | ')} |`),
  ];
}

function planKind(e: PortfolioEntry): string | null {
  return e.facts.find((f) => f.key === 'plan_kind')?.display ?? null;
}

function planMoney(e: PortfolioEntry): string | null {
  const f = e.facts.find((x) => x.key === 'opportunity_gross_profit' || x.key === 'opportunity_revenue');
  return f ? `${f.display} in ${f.key === 'opportunity_gross_profit' ? 'gross profit' : 'revenue'}` : null;
}

function planLine(e: PortfolioEntry): string {
  const said = e.facts.find((f) => f.key === 'plan_said')?.display ?? null;
  const head = [withNumber(e), planKind(e), planMoney(e)].filter(Boolean).join(', ');
  return said ? `${head}. ${said}` : head;
}

function withNumber(e: PortfolioEntry): string {
  return e.accountNumber ? `${e.name} (${e.accountNumber})` : e.name;
}

function spokenPortfolio(result: PortfolioResult): string {
  if (result.startAt > 1) return continuedPortfolio(result);
  const lead = result.entries[0];
  const figure = spokenFigure(result.view, lead);
  const inGroup = result.group ? ` in ${result.group.name}` : '';
  const opener = ((): string => {
    switch (result.view) {
      case 'type_mix': {
        if (lead.facts[0]?.key !== 'sales_this_year')
          return `Most of your accounts are ${lead.name}${figure ? `, ${figure} of them` : ''}.`;
        const held = lead.facts.find((f) => f.key === 'accounts_of_type');
        return `${lead.name} is your largest customer type by sales${figure ? `, ${figure}` : ''}${held ? ` from ${held.display} accounts` : ''}.`;
      }
      case 'opportunity':
        return `${lead.name} has the most behind it${figure ? `, ${figure}` : ''}.`;
      case 'group_items':
        return `${lead.name} is the most popular${inGroup}${figure ? `, ${figure}` : ''}.`;
      case 'group_leaders':
        return `${lead.name} is your largest${inGroup}${figure ? `, ${figure}` : ''}.`;
      case 'week_plan':
        return `Your plan starts with ${lead.name}${planKind(lead) ? `, ${planKind(lead)}` : ''}${planMoney(lead) ? `, ${planMoney(lead)}` : ''}.`;
      case 'group_opportunity':
        return `${lead.name} has the largest ${result.groupSaid ?? 'product group'} opportunity${figure ? `, ${figure} in gross profit` : ''}.`;
      case 'assignments':
        return `${assignedLine(result)} The largest is ${lead.name}${figure ? `, ${figure}` : ''}.`;
      case 'largest_gp':
        return `${lead.name} brings in the most gross profit${result.customerType ? ` of your ${result.customerType} accounts` : ''}${figure ? `, ${figure} in the last 12 months` : ''}.`;
      case 'smallest':
        return `${lead.name} is your smallest${result.customerType ? ` ${result.customerType}` : ''} account that bought in the last 12 months${figure ? `, ${figure}` : ''}.`;
      case 'largest':
        return `${lead.name} is your largest${result.customerType ? ` ${result.customerType} account` : ''}${result.window ? ` in ${result.window}` : result.span ? ` ${fromOrOn(result.span)}` : ''}${figure ? `, ${figure}` : ''}.`;
      case 'sales_between':
        return `${lead.name} had ${figure ?? 'sales'} in sales ${result.span ? fromOrOn(result.span) : 'in the last 12 months'}.`;
      case 'top_items':
        return `${lead.name} is your biggest seller${figure ? `, ${figure}` : ''}.`;
      case 'stopped':
        return result.span
          ? `${lead.name} bought nothing ${fromOrOn(result.span)}${figure ? `, ${figure} on record` : ''}.`
          : `${lead.name} has bought nothing in the last 12 months${figure ? `, ${figure} on record before that` : ''}.`;
      case 'returns':
        return `${lead.name} has returned the most${figure ? `, ${figure} in the last 12 months` : ''}.`;
      case 'group_gap':
        return `${lead.name} buys the most${inGroup} with nothing in ${result.without?.name ?? 'the other group'}${figure ? `, ${figure}` : ''}.`;
      case 'orders_up_sales_down':
        return `${lead.name} has the largest fall in sales on more orders${figure ? `, ${figure} in the last 12 months` : ''}.`;
      case 'one_order':
        return `${lead.name} placed one order ${result.span ? fromOrOn(result.span) : 'in the last 24 months'}${figure ? `, worth ${figure}` : ''}.`;
      case 'margin_down':
        return `${lead.name} has grown the most at a lower margin${figure ? `, ${figure} in the last 12 months` : ''}.`;
      case 'group_stopped': {
        const before = lead.facts.find((f) => f.key === 'group_sales_before');
        const group = lead.facts.find((f) => f.key === 'stopped_group');
        return `${lead.name} stopped buying ${group?.display ?? 'a product group'}${before ? `, ${before.display} the 12 months before` : ''}.`;
      }
      case 'call_first':
        return `Call ${lead.name} first${figure ? `, ${figure}` : ''}.`;
      case 'open_quotes':
        return `${lead.name} has the largest open quote${figure ? `, ${figure}` : ''}.`;
      case 'growth':
        return `${lead.name} is growing the most${result.customerType ? ` of your ${result.customerType} accounts` : ''}${figure ? `, ${figure}` : ''}.`;
      default:
        return `${lead.name} is falling the most${figure ? `, ${figure}` : ''}.`;
    }
  })();
  return `${opener}${entryList(result.view, result.entries.slice(1), 'Then ')}`;
}

function continuedPortfolio(result: PortfolioResult): string {
  const last = result.startAt + result.entries.length - 1;
  const what = result.view === 'type_mix' ? 'Customer types' : 'Accounts';
  const tail = result.nextStartAt === null ? ' That is the last of them.' : '';
  return `${what} ${result.startAt} to ${last}:${entryList(result.view, result.entries, '')}${tail}`;
}

function entryList(view: PortfolioView, entries: readonly PortfolioEntry[], lead: string): string {
  if (entries.length === 0) return '';
  const said = entries.map((e) => {
    const figure = spokenFigure(view, e);
    return figure ? `${e.name} ${figure}` : e.name;
  });
  return ` ${lead}${joinWords(said)}.`;
}

function spokenFigure(view: PortfolioView, entry: PortfolioEntry): string | null {
  if (view === 'group_stopped') {
    const group = entry.facts.find((f) => f.key === 'stopped_group');
    return group ? `in ${group.display}` : null;
  }
  if (view === 'call_first') {
    const signals = entry.facts.find((f) => f.key === 'call_signals');
    return signals ? `on ${signals.display} signals` : null;
  }
  if (view !== 'declines' && view !== 'growth') return entry.facts[0]?.display ?? null;
  const change = entry.facts.find((f) => f.key === 'yoy_sales_change');
  if (!change) return null;
  // a minus sign read aloud is heard as a pause, and the fall it marks is lost
  return `${(change.value ?? 0) < 0 ? 'down' : 'up'} ${change.display.replace(/^-/, '')}`;
}

function assignedLine(result: PortfolioResult): string {
  const held = result.accountsConsidered;
  const assigned = result.assigned ?? held;
  return assigned > held
    ? `You are assigned ${assigned} accounts, and I hold figures for ${held} of them.`
    : `You are assigned ${held} accounts.`;
}

function groupCountLine(result: PortfolioResult, group: { name: string; accounts: number }): string {
  const buyers = `${group.accounts.toLocaleString('en-US')} of your accounts buy ${group.name}`;
  const read = result.groupsRead ?? [];
  if (read.length > 1) return `${buyers}, across ${read.length} product groups.`;
  if (result.view !== 'group_gap' || !result.without || result.matched == null) return `${buyers}.`;
  return `${buyers}, and ${result.matched.toLocaleString('en-US')} of them ${result.matched === 1 ? 'buys' : 'buy'} nothing in ${result.without.name}.`;
}

// a word summed across several groups names each, since wire reaches crimpers as well as cable
function groupsReadLines(result: PortfolioResult): string[] {
  const read = result.groupsRead ?? [];
  const left = result.groupsLeftOut ?? [];
  const lines = read.length > 1 ? [`Groups read: ${joinWords(read)}.`] : [];
  if (left.length > 0)
    lines.push(
      `${joinWords(left)} ${left.length === 1 ? 'is' : 'are'} left out, since panelboards are power distribution gear. Ask about panelboards to count them.`,
    );
  return lines.length > 0 ? ['', ...lines] : [];
}

// no total, since nothing counted how many products the book holds
function rowsPageLine(result: PortfolioResult): string {
  const noun = PORTFOLIO_ROW_NOUN[result.view];
  const last = result.startAt + result.entries.length - 1;
  const range = result.entries.length === 1 ? `${result.startAt}` : `${result.startAt} to ${last}`;
  return `Showing ${noun} ${range}.${result.nextStartAt !== null ? ' Say more for the next few.' : ''}`;
}

// a plan for the week quotes each whisper's own sentence, which can name an item by its code
function planItems(entries: readonly PortfolioEntry[]): SpokenItem[] {
  return whisperItems(
    entries.flatMap((e) => e.facts.filter((f) => f.key === 'plan_said').map((f) => ({ text: f.display, productCategory: null }))),
  );
}

export function heldListAnswer(title: string, entries: readonly PortfolioEntry[], numbered: boolean, empty: string): GeneratedAnswer {
  if (entries.length === 0) return { spoken: empty, written: empty, factualClaims: [], suggestedTalkingPoints: [] };
  const row = (e: PortfolioEntry): string =>
    `${e.name}${e.facts.length > 0 ? ` - ${e.facts.map((f) => `${f.label} ${f.display}`).join(', ')}` : ''}`;
  const written = [`## ${title}`, ...entries.map((e, i) => `${numbered ? `${i + 1}.` : '-'} ${row(e)}`)].join('\n');
  const said = entries.map((e) => (e.facts[0] ? `${e.name} ${e.facts[0].display}` : e.name));
  return {
    spoken: `${title.charAt(0).toUpperCase()}${title.slice(1)}: ${joinWords(said)}.`,
    written,
    factualClaims: entries.flatMap((e) => [`Account: ${e.name}`, ...e.facts.map((f) => `${e.name} ${f.label}: ${f.display}`)]),
    suggestedTalkingPoints: [],
    spokenItems: planItems(entries),
  };
}

export function accountQuotesAnswer(result: PortfolioResult, name: string, order: QuoteOrder): GeneratedAnswer {
  const base = portfolioAnswer(result);
  const first = result.entries[0];
  if (!first) {
    const msg = `There are no open quotes on record for ${name}.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }
  const value = first.facts.find((f) => f.key === 'quote_value')?.display;
  const on = first.facts.find((f) => f.key === 'quoted_on')?.display;
  const why = order === 'largest' ? 'the largest of their open quotes' : 'the one open longest';
  const quote = [value ? `the ${value} quote` : 'the quote', on ? `from ${on}` : null].filter(Boolean).join(' ');
  const pick = `**Follow up first:** ${quote}, ${why}.`;
  const rows = base.written.split('\n');
  const body = (rows[0]?.startsWith('## ') ? rows.slice(1) : rows)
    .filter((r) => !r.startsWith('Nothing in your data links a quote'))
    .map((r) => r.replace(`- ${name} - `, '- '));
  const note = `Nothing in your data links a quote to an order, so these are listed ${order === 'largest' ? 'largest' : 'oldest'} first, as you chose.`;
  return {
    ...base,
    written: [`## ${name} - open quotes, ${order} first`, pick, '', ...body, '', note].join('\n').replace(/\n{3,}/g, '\n\n'),
    spoken: `For ${name}, follow up first on ${quote}, ${why}.`,
    factualClaims: [...base.factualClaims, pick],
  };
}

// the one opportunity a singular "the biggest" asks for, and why it ranks first, put ahead of the list it heads
export function biggestOpportunity(result: PortfolioResult): { written: string; spoken: string } | null {
  const first = result.entries[0];
  if (result.view !== 'group_opportunity' || result.startAt !== 1 || !first) return null;
  const shown = (key: string) => first.facts.find((f) => f.key === key)?.display ?? null;
  const [gp, bought, could, realistic] = ['gross_profit', 'bought', 'could_buy', 'realistic'].map((k) => shown(`opportunity_${k}`));
  const group = result.groupSaid ?? result.group?.name ?? 'that line';
  const worth = gp ? `, ${gp} in gross profit` : '';
  const why =
    bought && could ? ` They've bought ${bought} of ${group} over the last 24 months and could buy ${could} in the same 24 months.` : '';
  const real = realistic ? ` The realistic sales opportunity is ${realistic}.` : '';
  return {
    written: `**The biggest:** ${withNumber(first)}${worth}.${why}${real}`,
    spoken: `The biggest is ${first.name}${worth}.${why}`,
  };
}

export function portfolioAnswer(result: PortfolioResult, table = false): GeneratedAnswer {
  if (result.entries.length === 0) {
    const none = result.accountsConsidered === 0 && result.view !== 'stopped';
    const msg = none ? "I don't have any accounts against your name." : emptyPortfolio(result);
    const claims = none ? [] : [`Accounts considered: ${result.accountsConsidered}`];
    return { spoken: msg, written: msg, factualClaims: claims, suggestedTalkingPoints: [] };
  }

  const row = (e: PortfolioResult['entries'][number]): string =>
    result.view === 'week_plan'
      ? planLine(e)
      : `${withNumber(e)}${e.facts.length > 0 ? ` - ${e.facts.map((f) => `${f.label} ${f.display}`).join(', ')}` : ''}`;
  const ofType = result.customerType
    ? result.view === 'growth'
      ? `your ${result.customerType} accounts growing the most year on year`
      : result.view === 'largest'
        ? `your largest ${result.customerType} accounts by sales${result.window ? ` in ${result.window}` : ''}`
        : result.view === 'largest_gp'
          ? `your largest ${result.customerType} accounts by gross profit in the last 12 months`
          : result.view === 'smallest'
            ? `your smallest ${result.customerType} accounts by sales in the last 12 months, among those that bought in that time`
            : `your ${result.customerType} accounts`
    : null;
  const viewTitle = ofType
    ? ofType
    : result.view === 'group_opportunity'
      ? `the largest ${result.groupSaid ?? 'product group'} opportunities across your accounts, by gross profit`
      : result.view === 'week_plan'
        ? result.planGoal === 'everything'
          ? 'your plan for the week, the largest whispers of every kind across your accounts'
          : `your plan for the week to ${planGoalAim(result.planGoal)}, the largest whispers across your accounts`
        : result.view === 'group_gap' && result.group && result.without
          ? `your accounts buying ${result.group.name} and nothing in ${result.without.name}, over the last year`
          : result.group
            ? // both read the last year of each account's sales in the group
              `${result.view === 'group_items' ? 'the most popular items in' : 'your largest accounts in'} ${result.group.name}, over the last year`
            : result.window
              ? `your largest accounts by sales in ${result.window}`
              : result.span
                ? spanTitle(result, result.span)
                : PORTFOLIO_TITLE[result.view];
  const title = result.title ?? viewTitle;
  // the accounts held are no count of those that stopped, nor of those with sales that the smallest rank, so neither page names a total
  const stoppedPage = `Showing ${result.startAt} to ${result.startAt + result.entries.length - 1}.${result.nextStartAt !== null ? ' Say more for the next few.' : ''}`;
  const page = !result.partial
    ? []
    : result.view === 'stopped' || result.view === 'group_stopped' || result.view === 'smallest'
      ? [stoppedPage]
      : portfolioRowsAreAccounts(result.view) || result.view === 'open_quotes' || result.view === 'week_plan'
        ? [feedPageLine(result.startAt, result.entries.length, result.matched ?? result.accountsConsidered, result.nextStartAt !== null)]
        : [rowsPageLine(result)];

  const written = [
    `## ${title}`,
    ...(result.group ? [groupCountLine(result, result.group), ''] : []),
    ...(result.view === 'assignments' && result.startAt === 1 ? [assignedLine(result), ''] : []),
    ...(table ? portfolioTable(result) : result.entries.map((e) => `- ${row(e)}`)),
    ...(result.startAt === 1 ? groupsReadLines(result) : []),
    ...(result.view === 'call_first' && result.entries.length > 0
      ? ['', result.quotesHeld ? CALL_FIRST_NOTE_QUOTES : CALL_FIRST_NOTE]
      : []),
    ...(result.view === 'open_quotes' && result.startAt === 1 ? ['', OPEN_QUOTES_NOTE] : []),
    ...(result.view === 'week_plan' && result.startAt === 1 ? ['', WEEK_PLAN_NOTE] : []),
    ...(result.view === 'week_plan' && result.nextStartAt !== null ? [...(result.startAt === 1 ? [] : ['']), WEEK_PLAN_MORE] : []),
    ...(result.view === 'growth' && result.startAt === 1 && result.entries.length > 0 ? ['', GROWTH_NOTE] : []),
  ].join('\n');

  const spoken = spokenPortfolio(result);
  // its own wording carries these whether or not the list was paged, so a correct answer is not flagged for saying the book size
  const counts = [
    `Accounts considered: ${result.accountsConsidered}`,
    ...(result.assigned ? [`Accounts assigned: ${result.assigned}`] : []),
    ...(result.group ? [`Accounts buying ${result.group.name}: ${result.group.accounts}`] : []),
    ...((result.groupsRead?.length ?? 0) > 1 ? [`Product groups read: ${result.groupsRead?.length}`] : []),
    ...(result.startAt > 1 ? [`Showing accounts ${result.startAt} to ${result.startAt + result.entries.length - 1}`] : []),
  ];

  const base: GeneratedAnswer = {
    spoken,
    written,
    factualClaims: [
      ...result.entries.flatMap((e) => [`Account: ${e.name}`, ...e.facts.map((f) => `${e.name} ${f.label}: ${f.display}`)]),
      ...counts,
      ...page,
    ],
    suggestedTalkingPoints: [],
    ...(result.view === 'group_items' || result.view === 'top_items'
      ? {
          spokenItems: spokenItems(
            result.entries.map((e) => ({ shown: [e.name], codes: [e.itemCode ?? e.name], group: result.group?.name ?? null })),
          ),
        }
      : result.view === 'week_plan'
        ? { spokenItems: planItems(result.entries) }
        : {}),
  };
  return compose(
    base,
    frame({
      category: 'Revenue',
      topic: PORTFOLIO_TOPIC[result.view],
      source: 'their own transaction data',
      hasFacts: true,
      incomplete: result.partial,
    }),
  );
}
