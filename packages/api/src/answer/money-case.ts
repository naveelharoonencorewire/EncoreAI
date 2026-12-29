import type { IncentiveProgram, JobFacts, SavingRange, SourceLink } from '@nudge/shared';

// where an input came from, shown beside it, since a business case has to tell the rep's figures from estimates and assumptions
export type CaseInputKind = 'rep' | 'estimate' | 'assumption';

// a single figure has low and high the same, and an estimate from more than one source keeps its range
export interface CaseInput {
  low: number;
  high: number;
  kind: CaseInputKind;
  // a published estimate's pages and the day they were read
  sources?: SourceLink[];
  read?: string;
  // what code said about pages that gave different figures or were set aside as older
  notes?: string[];
}

export interface MoneyCase {
  cost: CaseInput | null;
  spend: CaseInput | null;
  // a percentage of the spend
  saving: CaseInput | null;
  annualSaving: { low: number; high: number } | null;
  // the cost less confirmed incentives, of which there are none until a program is confirmed
  netInvestment: { low: number; high: number } | null;
  paybackYears: { low: number; high: number } | null;
}

const fromRep = (n: number): CaseInput => ({ low: n, high: n, kind: 'rep' });

// the model's own range is an assumption (playbook 11.2) and a published one an estimate, and the rep's own figure always comes first
function savingInput(job: JobFacts | null | undefined, range: SavingRange | null | undefined): CaseInput | null {
  if (job?.saving) return fromRep(job.saving.percent);
  if (!range) return null;
  if (range.source === 'own estimate') return { low: range.low, high: range.high, kind: 'assumption' };
  return { low: range.low, high: range.high, kind: 'estimate', sources: range.sources ?? [], read: range.read, notes: range.notes };
}

// the playbook's formulas: annual saving is the spend times the saving, payback the net cost over the annual saving
export function moneyCase(job: JobFacts | null | undefined, range?: SavingRange | null): MoneyCase | null {
  const figure = (kind: string): number | undefined => job?.figures?.find((f) => f.kind === kind)?.amount;
  const costAt = figure('project cost');
  const spendAt = figure('annual energy spend');
  const cost = costAt !== undefined ? fromRep(costAt) : null;
  const spend = spendAt !== undefined ? fromRep(spendAt) : null;
  const saving = savingInput(job, range);
  if (!cost && !spend && !saving) return null;
  const annualSaving = spend && saving ? { low: (spend.low * saving.low) / 100, high: (spend.high * saving.high) / 100 } : null;
  const netInvestment = cost ? { low: cost.low, high: cost.high } : null;
  const paybackYears =
    netInvestment && annualSaving && annualSaving.low > 0
      ? { low: netInvestment.low / annualSaving.high, high: netInvestment.high / annualSaving.low }
      : null;
  return { cost, spend, saving, annualSaving, netInvestment, paybackYears };
}

const dollars = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;
const years = (n: number): string => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} year${n === 1 ? '' : 's'}`;
const percent = (n: number): string => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;

function shown(v: { low: number; high: number }, say: (n: number) => string): string {
  return v.low === v.high ? say(v.low) : `${say(v.low)} to ${say(v.high)}`;
}

export function readOn(iso: string | undefined): string | null {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    : null;
}

function saidBy(input: CaseInput): string {
  if (input.kind === 'rep') return 'your figure';
  if (input.kind === 'assumption') return 'my own estimate, not checked against a source';
  const read = readOn(input.read);
  const pages = (input.sources ?? []).length;
  const from = pages === 0 ? '' : pages === 1 ? ' from the page below' : ` from the ${pages} pages below`;
  return `a published estimate${from}${read ? `, read ${read}` : ''}`;
}

// the inputs with where each came from, then the arithmetic written out, then what the total leaves out
export function caseLines(c: MoneyCase | null): string[] {
  if (!c) return [];
  const lines: string[] = [];
  if (c.cost) lines.push(`Project cost: ${shown(c.cost, dollars)} (${saidBy(c.cost)})`);
  if (c.spend) lines.push(`Energy spend: ${shown(c.spend, dollars)} a year (${saidBy(c.spend)})`);
  if (c.saving)
    lines.push(`Expected saving: ${shown(c.saving, percent)} of the energy spend (${saidBy(c.saving)})`, ...(c.saving.notes ?? []));
  if (c.spend && c.saving && c.annualSaving)
    lines.push(
      `Annual saving: ${shown(c.annualSaving, dollars)} a year, worked out as ${shown(c.saving, percent)} of ${shown(c.spend, dollars)}`,
    );
  if (c.netInvestment && c.annualSaving && c.paybackYears)
    lines.push(
      `Simple payback: ${shown(c.paybackYears, years)}, worked out as ${shown(c.netInvestment, dollars)} divided by ${shown(c.annualSaving, dollars)}, before any incentive`,
    );
  if (c.paybackYears) lines.push('Not counted: any utility incentive, and maintenance savings, which need a basis of their own');
  return lines;
}

// a published fixed amount fits the job when it's a flat sum, or an amount a fixture and the rep gave a fixture count
function fittedAmount(p: IncentiveProgram, job: JobFacts | null | undefined): { total: number; how: string } | null {
  if (!p.amount) return null;
  if (p.amount.per === 'project') return { total: p.amount.dollars, how: dollars(p.amount.dollars) };
  const count = job?.size?.unit === 'fixtures' ? job.size.amount : null;
  if (!count) return null;
  const total = p.amount.dollars * count;
  return { total, how: `${dollars(total)} (${dollars(p.amount.dollars)} a fixture times your ${count.toLocaleString('en-US')} fixtures)` };
}

// beside the payback and never in it, since an incentive counts toward net investment only once the utility approves it
export function incentivePaybackLines(
  c: MoneyCase | null,
  programs: readonly IncentiveProgram[],
  job: JobFacts | null | undefined,
): string[] {
  if (!c?.netInvestment || !c.annualSaving || !c.paybackYears || c.annualSaving.low <= 0) return [];
  const lines: string[] = [];
  for (const p of programs) {
    const fit = p.kind === 'tax' ? null : fittedAmount(p, job);
    if (!fit) continue;
    const net = { low: c.netInvestment.low - fit.total, high: c.netInvestment.high - fit.total };
    if (net.low <= 0) continue;
    const payback = { low: net.low / c.annualSaving.high, high: net.high / c.annualSaving.low };
    lines.push(
      `If ${p.name} is approved at ${fit.how}, the payback would be ${shown(payback, years)}, worked out as ${shown(net, dollars)} divided by ${shown(c.annualSaving, dollars)}`,
    );
  }
  return lines;
}

// said in the case when the rep chose a source and nothing came back from it, so the missing payback isn't a silent gap
export function noSavingLine(source: SavingRange['source']): string {
  return source === 'web'
    ? "Expected saving: the web search found no published range for this job, so there's no payback yet"
    : "Expected saving: I couldn't estimate one for this job, so there's no payback yet";
}

// the payback as the short spoken version says it, or null when there's none to say
export function paybackSaid(c: MoneyCase | null): string | null {
  if (!c?.paybackYears || !c.saving) return null;
  const by =
    c.saving.kind === 'rep'
      ? 'On your figures'
      : c.saving.kind === 'assumption'
        ? `On your figures and my own estimate of a ${shown(c.saving, percent)} saving`
        : `On your figures and a published saving of ${shown(c.saving, percent)}`;
  return `${by}${c.saving.kind === 'rep' ? '' : ','} it pays back in ${shown(c.paybackYears, years)}, before any incentive.`;
}
