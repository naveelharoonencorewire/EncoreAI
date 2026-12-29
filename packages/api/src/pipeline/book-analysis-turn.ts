import { accountInShareAsked, countFromText, levelAndFall, topCounts } from '@nudge/shared';
import type { AnalysisNotWorkedOut, BookAnalysis, GeneratedAnswer, MetricFact, PortfolioResult } from '@nudge/shared';
import type { AnalysisAsk } from '../data/book-analysis';
import { portfolioNotice } from '../answer/list-notices';
import { joinWords } from '../answer/answer-layout';
import type { TurnContext } from './turn-context';
import type { PipelineResult } from './pipeline-result';
import { say } from './answer-shapes';

const NOT_IN_FEED = "Sales figures aren't in your feed, so I can't work that out across your book.";

// "which 20 customers" names a count with no ranking word beside it, which the general count reader leaves alone
const NAMED_COUNT = /\b(?:which|what|the|my|our)\s+(\d{1,2})\s+(?:customers|accounts|clients)\b/i;

export function analysisRows(text: string): number | null {
  const n = countFromText(text) ?? Number(NAMED_COUNT.exec(String(text ?? ''))?.[1] ?? NaN);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const GROUPS_BEHIND = /\bproduct\s+groups?\b|\bgroups?\s+(?:contributing|behind|driving)\b/i;

function shown(facts: readonly MetricFact[], key: string): string | null {
  return facts.find((f) => f.key === key)?.display ?? null;
}

function withLead(answer: GeneratedAnswer, lead: readonly string[], tail: readonly string[]): GeneratedAnswer {
  const before = lead.filter(Boolean).join(' ');
  const after = tail.filter(Boolean).join(' ');
  return {
    ...answer,
    written: [before, answer.written, after].filter(Boolean).join('\n\n'),
    spoken: [before, answer.spoken, after].filter(Boolean).join(' '),
    factualClaims: [...answer.factualClaims, ...(before ? [before] : [])],
  };
}

function leadLines(kind: BookAnalysis, r: PortfolioResult): string[] {
  const f = r.bookFacts ?? [];
  const book = shown(f, 'book_sales');
  const before = shown(f, 'book_sales_before');
  const change = shown(f, 'book_change');
  if (kind === 'share_of_book' && book)
    return [`Across your book, sales in the last 12 months were ${book}, and each account's share of that is beside its sales.`];
  if (kind === 'concentration') {
    const lines: string[] = [];
    const held = typeof r.matched === 'number' ? r.matched : Infinity;
    const tops = f.filter((x) => /^top_\d+$/.test(x.key));
    // a book of fewer accounts than the count asked has no top that size, and its whole book would be passed off as one
    for (const k of tops.filter((x) => (x.value ?? 0) <= held)) {
      const sales = shown(f, `${k.key}_sales`);
      const share = shown(f, `${k.key}_share`);
      if (sales && share)
        lines.push(`Your top ${k.display} ${k.value === 1 ? 'account' : 'accounts'} sold ${sales}, ${share} of your book.`);
    }
    const over = tops.filter((x) => (x.value ?? 0) > held).map((x) => x.display);
    if (over.length > 0)
      lines.push(
        `Only ${held} of your accounts have sales, so your top ${joinWords(over)} ${over.length === 1 ? 'is' : 'are each'} the whole book.`,
      );
    if (book) lines.push(`Across your book, sales in the last 12 months were ${book}.`);
    return lines;
  }
  if ((kind === 'contribution_up' || kind === 'contribution_down') && book && before && change) {
    const lines = [`Across your book, sales were ${book} in the last 12 months against ${before} the year before, a change of ${change}.`];
    const rises = shown(f, 'book_rises');
    const falls = shown(f, 'book_falls');
    if (rises) lines.push(`Your book fell overall, so each account's part is of all the rises added together, ${rises}.`);
    if (falls) lines.push(`Your book grew overall, so each account's part is of all the falls added together, ${falls}.`);
    return lines;
  }
  if (kind === 'level_fall' && typeof r.matched === 'number' && r.matched > 0)
    return [
      `${r.matched} of your accounts had sales ${r.amounts ?? 'at that level'}${r.matched > r.entries.length ? `, and these are the ${r.entries.length} that fell the most` : ''}.`,
    ];
  return [];
}

function namedShare(name: string, r: PortfolioResult): string | null {
  const f = r.bookFacts ?? [];
  const book = shown(f, 'book_sales');
  const sales = shown(f, 'named_sales');
  const share = shown(f, 'named_share');
  if (!book) return null;
  if (sales && share) return `${name} makes up ${share} of your book, ${sales} of ${book} in the last 12 months.`;
  return `${name} has no sales in the last 12 months, so it makes up none of your book's ${book}.`;
}

// a question a whole-book view mostly holds, answered from that view with the share or contribution worked out beside each account
export async function bookAnalysisTurn(ctx: TurnContext, analysis: AnalysisNotWorkedOut & { book: BookAnalysis }): Promise<PipelineResult> {
  const { text, spans, state, scope, voice, mark, annotate, timed } = ctx;
  const { tools, answers, validator, stateStore, resolver } = ctx.deps;
  const kind = analysis.book;
  state.pendingClarification = null;
  state.pendingFollowUp = null;
  state.pendingBook = null;
  state.clarifyStreak = 0;
  state.lastIntent = 'portfolio';
  const finish = (
    outcome: PipelineResult['outcome'],
    answer: GeneratedAnswer,
    asOf: string | null,
    result: PortfolioResult | null,
  ): PipelineResult => {
    stateStore.save(state);
    return {
      outcome,
      answer,
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf,
      intent: 'portfolio',
      tool: 'GetPortfolio',
      resolvedCustId: null,
      resolvedCustomerName: null,
      spans,
      llmCalls: [],
      listNotice: result ? portfolioNotice(result) : null,
    };
  };
  if (!scope.allowedCategories.includes('Revenue')) {
    mark('classify', 'ok', `asked for ${analysis.what}, and their feed carries no sales figures`);
    return finish('not_found', say(NOT_IN_FEED), null, null);
  }
  mark('classify', 'ok', `asked for ${analysis.what}, worked out from the book's sales with no model`);

  const named = kind === 'share_of_book' ? accountInShareAsked(text) : null;
  const resolved = named ? await timed('resolve', 'ok', () => resolver.resolve(named, scope)) : null;
  const account = resolved?.status === 'resolved' ? (resolved.customer ?? null) : null;
  const ask: AnalysisAsk = {
    kind,
    rows: kind === 'concentration' ? null : analysisRows(text),
    tops: kind === 'concentration' ? topCounts(text) : undefined,
    level: kind === 'level_fall' ? levelAndFall(text) : null,
    custId: account?.custId ?? null,
  };
  if (kind === 'level_fall' && !ask.level) {
    mark('classify', 'ok', 'a sales level and a fall were asked without a figure for each');
    return finish(
      'unsupported',
      say('Tell me the sales level and the percentage fall, such as over $100,000 and down more than 20%.'),
      null,
      null,
    );
  }
  const parts = await timed('tool', 'ok', () => tools.runBookAnalysis(scope, ask));
  const [first, second] = parts;
  annotate(
    `GetPortfolio worked out ${kind} from the book's sales, ${parts.map((p) => `${p.view} ${p.entries.length} of ${p.matched ?? 0}`).join(', ')}, as of ${first.asOf}`,
  );
  const dates = first.covers ? `Dates covered: ${first.covers}.` : null;

  if (account) {
    const line = namedShare(account.name, first);
    if (line) {
      const answer = say(dates ? `${line} ${dates}` : line);
      const v = validator.validateFacts(
        answer,
        [{ value: null, display: account.name }, ...(first.bookFacts ?? [])],
        first.asOf,
        account.name,
        first.covers ?? null,
      );
      mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
      return { ...finish('answered', answer, first.asOf, null), resolvedCustId: account.custId, resolvedCustomerName: account.name };
    }
  }
  const unfound = named && !account ? `I can't find ${named} among your accounts, so here is each account's share of your book.` : null;
  // the read holds the last 12 months and the year before, so a calendar year named with the level is answered on the year before and said so
  const yearLine = ask.level?.yearNamed
    ? `I hold the last 12 months and the year before, and no calendar year on its own, so the level is set on ${ask.level.on === 'current' ? 'the last 12 months' : 'the year before'}.`
    : null;

  if (kind === 'level_fall' && first.entries.length === 0) {
    const none = `None of your ${first.accountsConsidered} accounts had sales ${first.amounts ?? 'at that level'}.`;
    const answer = say([none, yearLine, dates].filter(Boolean).join(' '));
    const v = validator.validatePortfolio(answer, first);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    return finish('not_found', answer, first.asOf, first);
  }

  const missing =
    kind === 'contribution_down' && GROUPS_BEHIND.test(text)
      ? "I can't yet work out which product groups are behind each account's fall. Ask about one account's product groups to see where it moved."
      : null;
  const main = withLead(
    answers.portfolio(first),
    [unfound ?? '', ...leadLines(kind, first)],
    second ? [] : [missing ?? '', yearLine ?? '', dates ?? ''],
  );
  const checks = [validator.validatePortfolio(main, first)];
  let answer = main;
  if (second) {
    const rest = withLead(answers.portfolio(second), [], [dates ?? '']);
    checks.push(validator.validatePortfolio(rest, second));
    const joined = answers.withParts(main, [rest], false).answer;
    answer = voice ? { ...joined, spoken: `${main.spoken} ${rest.spoken}` } : joined;
  }
  const violations = checks.flatMap((c) => (c.ok ? [] : c.violations));
  mark('validate', violations.length === 0 ? 'ok' : 'fallback', violations.length === 0 ? undefined : violations.join('; '));
  if (first.entries.length > 0) {
    const list = { view: first.view, group: null, entries: first.entries };
    state.heldList = { original: list, shown: list };
    state.listAge = 0;
  }
  const empty = parts.every((p) => p.entries.length === 0);
  return finish(empty ? 'not_found' : 'answered', answer, first.asOf, first);
}
