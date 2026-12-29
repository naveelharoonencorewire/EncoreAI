import { describeJob, figuresToFindOut, withSources } from '@nudge/shared';
import type { CustomerRef, GeneratedAnswer, IncentiveFindings, JobFacts, SavingRange, SavingSource } from '@nudge/shared';
import { caseLines, incentivePaybackLines, moneyCase, noSavingLine, paybackSaid } from './money-case';

export interface CaseReads {
  customer: CustomerRef;
  job: JobFacts | null;
  savingRange?: SavingRange | null;
  // the source the rep chose for the saving when it returned nothing
  savingMissed?: SavingSource | null;
  // only what an earlier brief already found, since a payback question never starts a search for them
  incentives?: IncentiveFindings | null;
}

function joined(parts: readonly string[]): string {
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '');
}

// the brief's money case on its own, each figure the rep's or a labelled estimate and every sum worked out in code
export function moneyCaseAnswer(r: CaseReads): GeneratedAnswer {
  const money = moneyCase(r.job, r.savingRange);
  const job = describeJob(r.job);
  const incentives = incentivePaybackLines(money, r.incentives?.programs ?? [], r.job);
  const missed = r.savingMissed && !money?.saving ? [noSavingLine(r.savingMissed)] : [];
  const lines = [...caseLines(money), ...incentives, ...missed];
  // a payback is never worked out from a gap, so what it still needs is named
  const gaps = money?.paybackYears ? [] : figuresToFindOut(r.job);
  const short =
    gaps.length > 0
      ? `${missed.length > 0 ? '' : "There's no payback yet. "}It still needs ${joined(gaps.map((g) => g.said))}.`
      : money?.paybackYears
        ? null
        : "With no saving to expect there's no payback to work out.";
  const header = job ? [`What I know about the job: ${job}.`] : [];
  const page = [
    `## ${r.customer.name} - payback on the job`,
    ...header,
    '',
    ...lines.map((l) => `- ${l}`),
    ...(short ? ['', short, ...gaps.map((g) => `- ${g.written}`)] : []),
  ]
    .join('\n')
    .trim();
  const sources = [
    ...(money?.saving?.kind === 'estimate' ? (money.saving.sources ?? []) : []),
    ...(incentives.length > 0 ? (r.incentives?.sources ?? []) : []),
  ];
  const spoken =
    paybackSaid(money) ??
    (gaps.length > 0
      ? `I can't work out the payback for ${r.customer.name} yet. I still need ${joined(gaps.map((g) => g.said))}.`
      : `I can't work out a payback for ${r.customer.name} from what you've told me.`);
  return {
    spoken: lines.length > 0 ? `${spoken} The working is on screen.` : spoken,
    written: withSources(page, sources),
    factualClaims: [...header, ...lines],
    suggestedTalkingPoints: [],
  };
}
