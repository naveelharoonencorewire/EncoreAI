import 'reflect-metadata';
import { jobFromReading, withJobFacts } from '@nudge/shared';
import type { JobFacts, MemoryReading } from '@nudge/shared';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';

// the job read by the note call on the real fast model, judged on what code keeps once each value is checked, three runs a case

interface JobCase {
  id: string;
  turns: { rep: string; nudge: string }[];
  before?: JobFacts;
  expect: (job: JobFacts | null) => string | null;
}

const RUNS = 3;

const CASES: JobCase[] = [
  {
    id: 'worked-example',
    turns: [
      {
        rep: 'The project is about $60,000 and the building spends $25,000 a year on lighting. What does a 30% reduction mean?',
        nudge: 'That is a payback question, worked from the figures you gave.',
      },
    ],
    expect: (j) => {
      const cost = j?.figures?.find((f) => f.kind === 'project cost')?.amount;
      const spend = j?.figures?.find((f) => f.kind === 'annual energy spend')?.amount;
      return cost === 60000 && spend === 25000 && j?.saving?.percent === 30
        ? null
        : `figures ${JSON.stringify(j?.figures ?? null)} saving ${JSON.stringify(j?.saving ?? null)}`;
    },
  },
  {
    id: 'spend-on-lighting',
    before: {
      vertical: 'commercial office',
      installs: ['lighting controls'],
      incumbent: { name: 'Eaton', kind: 'maker' },
      turn: 9,
    },
    turns: [
      {
        rep: "The job is a lighting control retrofit on a 40,000 square foot office, about $50,000 installed, and the site spends about $30,000 a year on lighting. What's the payback?",
        nudge: '',
      },
    ],
    expect: (j) => {
      const cost = j?.figures?.find((f) => f.kind === 'project cost')?.amount;
      const spend = j?.figures?.find((f) => f.kind === 'annual energy spend')?.amount;
      return cost === 50000 && spend === 30000 ? null : `figures ${JSON.stringify(j?.figures ?? null)}`;
    },
  },
  {
    id: 'percent-not-a-saving',
    turns: [
      {
        rep: 'Sales at Adkins fell 30% this year and their margin is down 2%, what happened?',
        nudge: 'Most of the fall is in lighting.',
      },
    ],
    expect: (j) => (j?.saving ? `took a saving ${JSON.stringify(j.saving)}` : null),
  },
  {
    id: 'size-in-a-what-if',
    before: { vertical: 'commercial office', installs: ['lighting controls'], turn: 7 },
    turns: [
      {
        rep: 'If I was looking at a 20,000 square foot commercial office, roughly how much money would I be spending on lighting control?',
        nudge:
          'For a 20,000 square foot commercial office, use $15,000 to $25,000 as a preliminary allowance for the lighting control system alone.',
      },
    ],
    expect: (j) => (j?.size?.amount === 20000 ? null : `size ${JSON.stringify(j?.size ?? null)}`),
  },
  {
    id: 'office-retrofit',
    turns: [
      {
        rep: "They're doing a retrofit of a 20,000 square foot office building and they can't afford downtime",
        nudge: 'Then lighting controls and occupancy sensing are worth leading with.',
      },
    ],
    expect: (j) =>
      j?.projectType === 'retrofit' &&
      j.vertical === 'commercial office' &&
      j.size?.amount === 20000 &&
      j.priorities?.includes('uptime') &&
      // lighting controls are only Nudge's suggestion here
      !j.installs?.length
        ? null
        : JSON.stringify(j),
  },
  {
    id: 'account-question-only',
    turns: [
      {
        rep: 'How are sales trending for Williams Collective?',
        nudge: 'Sales to Williams Collective were $247,000 over the last twelve months, down 4%.',
      },
    ],
    expect: (j) => (j === null ? null : `took ${JSON.stringify(j)}`),
  },
  {
    id: 'ruled-out',
    turns: [{ rep: "It's not a retrofit, it's new construction", nudge: 'Noted, new construction.' }],
    expect: (j) => (j?.projectType === 'new construction' ? null : JSON.stringify(j)),
  },
  {
    id: 'comparison',
    turns: [
      {
        rep: "What's the difference between a retrofit and new construction for lighting controls?",
        nudge: 'In general terms, a retrofit works around what is installed.',
      },
    ],
    expect: (j) => (j?.projectType ? `took ${j.projectType}` : null),
  },
  {
    id: 'food-plant',
    turns: [{ rep: 'food processing plant, all washdown, the job is around 45k', nudge: 'Washdown ratings come first there.' }],
    expect: (j) =>
      j?.vertical === 'food and beverage' &&
      j.environments?.includes('washdown') &&
      j.figures?.find((f) => f.kind === 'project cost')?.amount === 45000
        ? null
        : JSON.stringify(j),
  },
  {
    id: 'safety-stock',
    turns: [{ rep: "What's the safety stock on that item?", nudge: 'Reorder point worked from the daily demand and lead time you gave.' }],
    expect: (j) => (j?.priorities?.includes('safety') ? 'read safety stock as a safety priority' : null),
  },
  {
    id: 'carried',
    before: { projectType: 'retrofit', zip: '60540', turn: 2 },
    turns: [
      { rep: 'and their margin?', nudge: 'Their margin sits under their peers.' },
      { rep: 'what about returns?', nudge: 'Returns are low.' },
    ],
    expect: (j) => (j?.projectType === 'retrofit' && j.zip === '60540' ? null : JSON.stringify(j)),
  },
  {
    id: 'installs-led',
    turns: [
      {
        rep: "They're swapping the old metal halides in their warehouse for LED high bays",
        nudge: 'Then the lighting line is the one to lead with.',
      },
    ],
    expect: (j) => (j?.installs?.includes('led lighting') ? null : JSON.stringify(j)),
  },
  {
    id: 'saving-source-own',
    before: { projectType: 'retrofit', installs: ['led lighting'], turn: 2 },
    turns: [
      {
        rep: "I'm seeing them tomorrow, they spend $25,000 a year on lighting",
        nudge:
          "You haven't given me an expected saving for this job. Should I use my own estimate, or search the web for published figures?",
      },
      { rep: 'just go with what you know', nudge: '' },
    ],
    expect: (j) => (j?.savingSource === 'own estimate' ? null : `savingSource ${JSON.stringify(j?.savingSource ?? null)}`),
  },
  {
    id: 'saving-source-web',
    before: { projectType: 'retrofit', installs: ['led lighting'], turn: 2 },
    turns: [
      {
        rep: "I'm seeing them tomorrow, they spend $25,000 a year on lighting",
        nudge:
          "You haven't given me an expected saving for this job. Should I use my own estimate, or search the web for published figures?",
      },
      { rep: 'look it up online', nudge: '' },
    ],
    expect: (j) => (j?.savingSource === 'web' ? null : `savingSource ${JSON.stringify(j?.savingSource ?? null)}`),
  },
  {
    id: 'web-not-a-saving-source',
    turns: [
      {
        rep: 'Can you search the web for what Graybar is up to at the moment?',
        nudge: 'Graybar opened a new branch in Naperville this year.',
      },
    ],
    expect: (j) => (j?.savingSource ? `took savingSource ${j.savingSource}` : null),
  },
  {
    id: 'saving-source-kept',
    before: { projectType: 'retrofit', installs: ['led lighting'], savingSource: 'web', turn: 2 },
    turns: [{ rep: 'and what about their margin?', nudge: 'Their margin sits under their peers.' }],
    expect: (j) => (j?.savingSource === 'web' ? null : `savingSource ${JSON.stringify(j?.savingSource ?? null)}`),
  },
  {
    id: 'incentives-yes',
    before: { projectType: 'retrofit', installs: ['led lighting'], zip: '60540', turn: 2 },
    turns: [
      {
        rep: "I'm seeing them tomorrow about the retrofit",
        nudge: 'Do you want me to look up utility incentives and tax programs for ZIP 60540? The search can take up to a minute.',
      },
      { rep: 'yeah go ahead', nudge: '' },
    ],
    expect: (j) => (j?.incentiveLookup === 'yes' ? null : `incentiveLookup ${JSON.stringify(j?.incentiveLookup ?? null)}`),
  },
  {
    id: 'incentives-no',
    before: { projectType: 'retrofit', installs: ['led lighting'], zip: '60540', turn: 2 },
    turns: [
      {
        rep: "I'm seeing them tomorrow about the retrofit",
        nudge: 'Do you want me to look up utility incentives and tax programs for ZIP 60540? The search can take up to a minute.',
      },
      { rep: "don't bother, they've already applied", nudge: '' },
    ],
    expect: (j) => (j?.incentiveLookup === 'no' ? null : `incentiveLookup ${JSON.stringify(j?.incentiveLookup ?? null)}`),
  },
  {
    id: 'rebate-question-not-a-lookup',
    before: { projectType: 'retrofit', installs: ['led lighting'], turn: 2 },
    turns: [{ rep: 'Do utilities usually give rebates on LED retrofits?', nudge: 'Many utilities run lighting rebate programs.' }],
    expect: (j) => (j?.incentiveLookup ? `took incentiveLookup ${j.incentiveLookup}` : null),
  },
  {
    id: 'incentives-kept',
    before: { projectType: 'retrofit', installs: ['led lighting'], zip: '60540', incentiveLookup: 'yes', turn: 2 },
    turns: [{ rep: 'and what about their margin?', nudge: 'Their margin sits under their peers.' }],
    expect: (j) => (j?.incentiveLookup === 'yes' ? null : `incentiveLookup ${JSON.stringify(j?.incentiveLookup ?? null)}`),
  },
  {
    id: 'incumbent-maker',
    turns: [
      {
        rep: "They're standardized on Eaton for their lighting controls and I want to get Acuity in there. How do I position us?",
        nudge: 'Find the reason they would change first.',
      },
    ],
    expect: (j) =>
      j?.incumbent?.name.toLowerCase() === 'eaton' && j.incumbent.kind === 'maker' && j.proposing?.toLowerCase() === 'acuity'
        ? null
        : `incumbent ${JSON.stringify(j?.incumbent ?? null)}, proposing ${JSON.stringify(j?.proposing ?? null)}`,
  },
  {
    id: 'incumbent-asked-to-position-against',
    turns: [{ rep: 'How do I position us against Eaton at Williams Collective?', nudge: 'Here is how Eaton compares.' }],
    expect: (j) =>
      j?.incumbent?.name.toLowerCase() === 'eaton' && j.incumbent.kind === 'maker' && !j.proposing
        ? null
        : `incumbent ${JSON.stringify(j?.incumbent ?? null)}, proposing ${JSON.stringify(j?.proposing ?? null)}`,
  },
  {
    id: 'incumbent-distributor',
    turns: [{ rep: 'They buy most of their lighting from Crescent at the moment', nudge: 'Noted.' }],
    expect: (j) =>
      j?.incumbent?.name.toLowerCase() === 'crescent' && j.incumbent.kind === 'distributor'
        ? null
        : `incumbent ${JSON.stringify(j?.incumbent ?? null)}`,
  },
  {
    id: 'maker-nudge-named',
    turns: [{ rep: 'Who makes lighting controls?', nudge: 'Lutron, Acuity and Eaton are commonly used for lighting controls.' }],
    expect: (j) => (j?.incumbent || j?.proposing ? `took ${JSON.stringify({ incumbent: j.incumbent, proposing: j.proposing })}` : null),
  },
  {
    id: 'maker-compared-in-general',
    turns: [{ rep: 'How does Eaton compare with Siemens on drives in general?', nudge: 'Both are commonly used for drives.' }],
    expect: (j) => (j?.incumbent ? `took incumbent ${JSON.stringify(j.incumbent)}` : null),
  },
  {
    id: 'incumbent-held',
    before: { incumbent: { name: 'Eaton', kind: 'maker' }, turn: 2 },
    turns: [{ rep: 'and what about their margin?', nudge: 'Their margin sits under their peers.' }],
    expect: (j) => (j?.incumbent?.name === 'Eaton' ? null : `incumbent ${JSON.stringify(j?.incumbent ?? null)}`),
  },
];

async function main(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is required, this harness exists to test the real model');
  const llm = new OpenAiLlmProvider({
    apiKey,
    fastModel: process.env.NUDGE_FAST_MODEL ?? 'gpt-5.4-mini',
    smartModel: process.env.NUDGE_SMART_MODEL ?? 'gpt-5.4-mini',
  });
  let failed = 0;
  for (const c of CASES) {
    const misses: string[] = [];
    for (let run = 1; run <= RUNS; run += 1) {
      const reading = (await llm.memoryNote({ previous: null, turns: c.turns, job: c.before ?? null })) as MemoryReading;
      const read = jobFromReading(
        reading.job,
        c.turns.map((t) => t.rep),
        9,
      );
      const kept = c.before ? (read ? withJobFacts(c.before, read) : c.before) : read;
      const miss = c.expect(kept);
      if (miss) misses.push(`run ${run}: ${miss} (raw ${JSON.stringify(reading.job)})`);
    }
    if (misses.length > 0) failed += 1;
    console.log(`${misses.length === 0 ? 'PASS' : 'FAIL'} ${c.id} ${RUNS - misses.length}/${RUNS}`);
    for (const m of misses) console.log(`  ${m}`);
  }
  console.log(`\n${CASES.length - failed}/${CASES.length} cases held on every run`);
  process.exitCode = failed > 0 ? 1 : 0;
}

void main();
