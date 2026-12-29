import 'reflect-metadata';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { ROUTING } from './routing-cases';
import { routeCase } from './routing-check';
import { SPOKEN_CASES, spokenCase, spokenSetup } from './spoken-routing-cases';
import { addToBaseline, compareToBaseline, comparisonLines, DROP_CHANCE } from './baseline-compare';
import type { Baseline } from './baseline-compare';

const BASELINE = resolve(__dirname, 'gate-baseline.json');

async function inBatches<T>(jobs: Array<() => Promise<T>>, width: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (next < jobs.length) {
        const at = next++;
        out[at] = await jobs[at]();
      }
    }),
  );
  return out;
}

// an outage or a rate limit is not a routing fault, so a call that failed to come back is tried again before it counts against the case
async function settled<T>(attempt: () => Promise<T>, failedToArrive: (r: T) => boolean): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await attempt();
      if (!failedToArrive(r)) return r;
    } catch {
      // tried again below
    }
    await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
  }
  return null;
}

async function main(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is required, the gate measures the real models');
  const runs = Number(process.env.GATE_RUNS ?? 3);
  const writing = process.argv.includes('--write');
  const llm = new OpenAiLlmProvider({
    apiKey,
    fastModel: process.env.NUDGE_FAST_MODEL ?? 'gpt-5.4-mini',
    smartModel: process.env.NUDGE_SMART_MODEL ?? 'gpt-5.4-mini',
  });
  const { tools, instructions } = spokenSetup();

  const jobs: Array<() => Promise<{ key: string; ok: boolean; arrived: boolean }>> = [];
  for (let n = 0; n < runs; n++) {
    for (const c of ROUTING) {
      jobs.push(async () => {
        const r = await settled(
          () => routeCase(llm, c),
          () => false,
        );
        return { key: `routing: ${c.id}`, ok: r !== null && r.errs.length === 0, arrived: r !== null };
      });
    }
    for (const c of SPOKEN_CASES) {
      jobs.push(async () => {
        const r = await settled(
          () => spokenCase(c, tools, instructions),
          (x) => x.got.startsWith('HTTP '),
        );
        return { key: `spoken: ${c.asked}`, ok: r?.ok === true, arrived: r !== null };
      });
    }
  }
  console.log(`${ROUTING.length} routing and ${SPOKEN_CASES.length} spoken cases, ${runs} runs each`);
  const results = await inBatches(jobs, Number(process.env.GATE_WIDTH ?? 8));
  const lost = results.filter((r) => !r.arrived).length;
  const passes: Record<string, number> = {};
  for (const r of results) passes[r.key] = (passes[r.key] ?? 0) + (r.ok ? 1 : 0);

  if (writing) {
    const base: Baseline = { runs, recorded: new Date().toISOString().slice(0, 10), cases: passes };
    writeFileSync(BASELINE, `${JSON.stringify(base, null, 2)}\n`, 'utf8');
    const short = Object.entries(passes).filter(([, p]) => p < runs);
    console.log(`baseline written: ${Object.keys(passes).length} cases, ${short.length} short of ${runs} of ${runs}`);
    for (const [k, p] of short) console.log(`  ${p}/${runs}  ${k}`);
    if (lost > 0) console.log(`${lost} calls never came back and count as failures, so re-record this baseline`);
    return;
  }

  if (!existsSync(BASELINE)) throw new Error('no baseline yet, record one with --write');
  const base = JSON.parse(readFileSync(BASELINE, 'utf8')) as Baseline;

  if (process.argv.includes('--add')) {
    writeFileSync(
      BASELINE,
      `${JSON.stringify(addToBaseline(base, passes, runs, new Date().toISOString().slice(0, 10)), null, 2)}\n`,
      'utf8',
    );
    console.log(`added ${runs} runs to the baseline, now ${base.runs + runs}`);
    if (lost > 0) console.log(`${lost} calls never came back and were added as failures`);
    return;
  }

  // a one run rule fails cases on unchanged prompts, so a drop counts only where the baseline makes it unlikely to be chance
  const compared = compareToBaseline(base, passes, runs);
  const dropped = compared.dropped;
  for (const l of comparisonLines(compared)) console.log(l);
  const total = Object.values(passes).reduce((a, b) => a + b, 0);
  const was = Object.values(base.cases).reduce((a, b) => a + b, 0);
  console.log(
    `\n${total} of ${Object.keys(passes).length * runs} case runs passed, against ${was} of ${Object.keys(base.cases).length * base.runs} in the baseline of ${base.recorded}`,
  );
  if (lost > 0) console.log(`${lost} calls never came back and count as failures`);
  if (dropped.length > 0) {
    console.log(
      `${dropped.length} case${dropped.length === 1 ? '' : 's'} dropped further than chance explains (under ${DROP_CHANCE}), so the gate fails`,
    );
    process.exit(1);
  }
  console.log(`no case dropped further than chance explains (under ${DROP_CHANCE})`);
}

void main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);
