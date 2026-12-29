import type { AnswerChart } from './answer-chart';
import type { JobFacts } from './job-facts';

export const BRIEF_SECTION_IDS = ['account', 'changed', 'money', 'lead', 'case', 'incentives', 'incumbent', 'ask'] as const;
export type BriefSectionId = (typeof BRIEF_SECTION_IDS)[number];

// each line is written by code from what a tool served, apart from the questions, which are the call prep's own and carry no figure
export interface BriefSection {
  id: BriefSectionId;
  title: string;
  lines: string[];
  // the one chart a brief saved before a section could hold two
  chart?: AnswerChart;
  charts?: AnswerChart[];
}

// a saved brief's single chart is read the same way as the list that replaced it
export function sectionCharts(section: Pick<BriefSection, 'chart' | 'charts'>): AnswerChart[] {
  return section.charts ?? (section.chart ? [section.chart] : []);
}

export interface VisitBrief {
  account: string;
  custId: number;
  customerType: string | null;
  playbook: { label: string; provisional: boolean } | null;
  // what the rep has said about the job, every part of it in their own words
  job: string | null;
  // the type, the selling angle and the job as the written answer words them, so the card and the text never differ
  header: string[];
  sections: BriefSection[];
  // what to find out before the money case can be worked, from what the rep has not yet said
  toFindOut: string[];
  asOf: string;
  partial: boolean;
}

export const BRIEF_TITLES: Readonly<Record<BriefSectionId, string>> = {
  account: 'The account in one look',
  changed: 'What changed',
  money: 'Where the money is',
  lead: "What I'd lead with",
  case: 'The money case',
  incentives: 'Incentives and tax',
  incumbent: 'Against the incumbent',
  ask: 'What to ask',
};

export const BRIEF_QUESTIONS_NOTE = 'The questions are my suggestions.';

export const TO_FIND_OUT_HEADING = 'To find out on the visit';

// the three figures a payback is worked out from, each as the page writes it and as the spoken reply says it
export function figuresToFindOut(job: JobFacts | null | undefined): Array<{ written: string; said: string }> {
  const has = (kind: string): boolean => (job?.figures ?? []).some((f) => f.kind === kind);
  return [
    ...(has('annual energy spend')
      ? []
      : [{ written: 'What the site spends on energy a year, from a recent utility bill', said: 'what the site spends on energy a year' }]),
    ...(has('project cost') ? [] : [{ written: 'The budget for the project', said: 'the budget for the project' }]),
    ...(job?.saving
      ? []
      : [{ written: "The saving to expect, from the maker's figures or an energy survey", said: 'the saving to expect' }]),
  ];
}

// what the money case needs from the rep, asked once and never again once it's said
export function stillToFindOut(job: JobFacts | null | undefined): string[] {
  return [
    ...(job?.projectType ? [] : ['What the job is: new build, retrofit, expansion or replacement']),
    ...(job?.size ? [] : ['How big it is: square feet, fixture count or control zones']),
    ...figuresToFindOut(job).map((f) => f.written),
    ...(job?.zip ? [] : ["The site's ZIP code, to look up utility incentives"]),
  ];
}

export function isVisitBrief(value: unknown): value is VisitBrief {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<VisitBrief>;
  return typeof v.account === 'string' && typeof v.custId === 'number' && Array.isArray(v.sections) && Array.isArray(v.toFindOut);
}
