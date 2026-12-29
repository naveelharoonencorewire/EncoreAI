import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { companyNamedIn, nameJoinedTo, namesSomethingToLookUp } from '@nudge/shared';
import type { SubjectReading } from '@nudge/shared';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { SUBJECT_CASES, type SubjectCase } from './subject-cases';

const RUNS = Number(process.env.RUNS ?? 3);
const AT_ONCE = Number(process.env.AT_ONCE ?? 6);

const bare = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function sameName(got: string | null, want: readonly string[]): boolean {
  if (want.length === 0) return got === null;
  if (!got) return false;
  const g = bare(got);
  return want.some((w) => {
    const b = bare(w);
    return g === b || g.includes(b) || b.includes(g);
  });
}

function judged(c: SubjectCase, r: SubjectReading | null): string[] {
  if (!r) return ['no reading'];
  const errs: string[] = [];
  const kinds = [c.expect.about, ...(c.expect.alsoFine ?? [])];
  if (!kinds.includes(r.about)) errs.push(`about ${r.about}, wanted ${kinds.join(' or ')}`);
  else if (c.expect.names && r.about !== 'trade' && r.about !== 'book' && !sameName(r.name, c.expect.names))
    errs.push(`name ${JSON.stringify(r.name)}, wanted ${JSON.stringify(c.expect.names)}`);
  return errs;
}

// the word rules' own reading, as the pipeline asks them whether a company is named
function byTheRules(c: SubjectCase): { named: boolean; lookUp: boolean } {
  const joined = c.accountInPlay ? nameJoinedTo(c.text, c.accountInPlay) : null;
  const found = joined ?? companyNamedIn(c.text);
  const company = c.expect.about === 'company';
  const named = company ? sameName(found, c.expect.names ?? []) : found === null;
  const lookUp = namesSomethingToLookUp(c.text) === company;
  return { named, lookUp };
}

async function main(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is required, this harness exists to test the real model');
  const llm = new OpenAiLlmProvider({
    apiKey,
    fastModel: process.env.NUDGE_FAST_MODEL ?? 'gpt-5.4-mini',
    smartModel: process.env.NUDGE_SMART_MODEL ?? 'gpt-5.4-mini',
  });
  const only = process.env.ONLY?.split(',');
  const cases = only ? SUBJECT_CASES.filter((c) => only.includes(c.id)) : SUBJECT_CASES;

  const jobs = cases.flatMap((c) => Array.from({ length: RUNS }, (_, run) => ({ c, run })));
  const results = new Map<string, { run: number; reading: SubjectReading | null; errs: string[] }[]>();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const { c, run } = jobs[next++];
      const reading = await llm
        .subjectReading({
          question: c.text,
          earlier: c.earlier ?? [],
          accountInPlay: c.accountInPlay ?? null,
          heldCompany: c.heldCompany ?? null,
        })
        .catch(() => null);
      const list = results.get(c.id) ?? [];
      list.push({ run, reading, errs: judged(c, reading) });
      results.set(c.id, list);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  let always = 0;
  let sometimes = 0;
  let rulesNamed = 0;
  let rulesLookUp = 0;
  const perRun = Array.from({ length: RUNS }, () => 0);
  const rows = cases.map((c) => {
    const list = (results.get(c.id) ?? []).sort((a, b) => a.run - b.run);
    const passes = list.filter((x) => x.errs.length === 0).length;
    list.forEach((x) => {
      if (x.errs.length === 0) perRun[x.run] += 1;
    });
    if (passes === RUNS) always += 1;
    else if (passes > 0) sometimes += 1;
    const rules = byTheRules(c);
    if (rules.named) rulesNamed += 1;
    if (rules.lookUp) rulesLookUp += 1;
    const mark = passes === RUNS ? 'PASS' : passes > 0 ? 'SOME' : 'FAIL';
    const seen = list.map((x) => (x.reading ? `${x.reading.about}:${x.reading.name ?? '-'}` : 'none')).join(' | ');
    const why = [...new Set(list.flatMap((x) => x.errs))].join('; ');
    console.log(
      `  ${mark} ${passes}/${RUNS}  ${c.id}${c.doubt ? ' (doubt)' : ''}  rules:${rules.named ? 'ok' : 'miss'}/${rules.lookUp ? 'ok' : 'miss'}  ${seen}${why ? `  [${why}]` : ''}`,
    );
    return { id: c.id, doubt: !!c.doubt, passes, readings: list.map((x) => x.reading), errs: why, rules };
  });

  const sure = rows.filter((r) => !r.doubt);
  console.log(`\n${always}/${cases.length} right in every run, ${sometimes} in some, per run ${perRun.join(', ')}`);
  console.log(`without the doubtful labels: ${sure.filter((r) => r.passes === RUNS).length}/${sure.length} right in every run`);
  console.log(
    `companyNamedIn and nameJoinedTo agree with the label on ${rulesNamed}/${cases.length}; namesSomethingToLookUp on ${rulesLookUp}/${cases.length}`,
  );
  if (process.env.OUT)
    writeFileSync(process.env.OUT, JSON.stringify({ runs: RUNS, perRun, always, sometimes, rulesNamed, rulesLookUp, rows }, null, 1));
}

void main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);
