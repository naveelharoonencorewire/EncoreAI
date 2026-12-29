import { describe, it, expect } from 'vitest';
import { describeJob, jobFor, jobFromReading, MEMORY_NOTE_BRIEF, percentIn, playbookFor, withJobFacts } from '@nudge/shared';
import type { MemoryNoteInput, MemoryReading } from '@nudge/shared';
import { freshState } from '../src/conversation/state.store';
import { stateFromSaved, stateToSave } from '../src/conversation/saved-state';
import { scopeFromToken } from '../src/auth/permission';
import { jobNow, refreshNote } from '../src/pipeline/conversation-memory';
import type { LlmProvider } from '../src/llm/llm.provider';

// the job the rep describes, read by the conversation note's own call and kept only where code can check each value

const REP = ['The project is about $60,000 and the building spends $25,000 a year on lighting.'];

describe('checking the job the model read', () => {
  it('keeps the selling guide worked example, each amount parsed by code from the rep quote', () => {
    const facts = jobFromReading(
      {
        figures: [
          { kind: 'project cost', said: 'about $60,000' },
          { kind: 'annual energy spend', said: '$25,000 a year on lighting' },
        ],
      },
      REP,
      1,
    );
    expect(facts?.figures).toEqual([
      { kind: 'project cost', amount: 60000, said: 'about $60,000' },
      { kind: 'annual energy spend', amount: 25000, said: '$25,000 a year on lighting' },
    ]);
  });

  it('drops an amount the rep never said, however the model words it', () => {
    expect(jobFromReading({ figures: [{ kind: 'project cost', said: '$65,000' }] }, REP, 1)).toBeNull();
    expect(jobFromReading({ figures: [{ kind: 'project cost', said: '$60,000 and $25,000' }] }, REP, 1)).toBeNull();
    expect(jobFromReading({ figures: [{ kind: 'project cost', amount: 60000 }] }, REP, 1)).toBeNull();
  });

  it('drops an amount quoted from what Nudge said', () => {
    const nudgeSaid = 'Their sales were $247,000 over the last twelve months.';
    expect(jobFromReading({ figures: [{ kind: 'project cost', said: '$247,000' }] }, ['What should I lead with?'], 1)).toBeNull();
    expect(nudgeSaid).toContain('$247,000');
  });

  it('keeps only values on the fixed lists, whatever case they come in', () => {
    const facts = jobFromReading(
      {
        projectType: 'Retrofit',
        vertical: 'commercial office',
        environments: ['washdown', 'underwater'],
        priorities: ['uptime', 'vibes'],
      },
      ['a retrofit of an office'],
      2,
    );
    expect(facts).toEqual({
      projectType: 'retrofit',
      vertical: 'commercial office',
      environments: ['washdown'],
      priorities: ['uptime'],
      turn: 2,
    });
    expect(jobFromReading({ projectType: 'demolition', vertical: 'space station' }, ['x'], 1)).toBeNull();
  });

  it('checks a size and a ZIP against the rep words too', () => {
    const rep = ["It's 20,000 square feet in Naperville, IL 60540"];
    const facts = jobFromReading({ size: { said: '20,000 square feet', unit: 'sq ft' }, zip: '60540' }, rep, 1);
    expect(facts).toMatchObject({ size: { amount: 20000, unit: 'sq ft' }, zip: '60540' });
    expect(jobFromReading({ size: { said: '30,000 square feet', unit: 'sq ft' }, zip: '60541' }, rep, 1)).toBeNull();
  });

  it('takes a size only where the rep named its unit with the number', () => {
    const office = ['If I was looking at a 20,000 square foot commercial office, how much would I spend?'];
    expect(jobFromReading({ size: { said: '20,000', unit: 'sq ft' } }, office, 1)?.size?.amount).toBe(20000);
    expect(jobFromReading({ size: { said: '120', unit: 'fixtures' } }, ['about 120 high bays'], 1)?.size?.amount).toBe(120);
    expect(jobFromReading({ size: { said: '45k', unit: 'sq ft' } }, ['food processing plant, the job is around 45k'], 1)).toBeNull();
    expect(jobFromReading({ size: { said: '20,000', unit: 'zones' } }, office, 1)).toBeNull();
  });

  it('reads a spoken amount in thousands', () => {
    const facts = jobFromReading({ figures: [{ kind: 'project cost', said: 'around 45k' }] }, ['the job is around 45k'], 1);
    expect(facts?.figures?.[0].amount).toBe(45000);
  });

  it('keeps an expected saving only as one percentage the rep said', () => {
    const words = ['they reckon a 30 percent cut in lighting energy'];
    expect(jobFromReading({ saving: { said: 'a 30 percent cut' } }, words, 1)?.saving).toEqual({ percent: 30, said: 'a 30 percent cut' });
    expect(jobFromReading({ saving: { said: '40%' } }, words, 1)).toBeNull();
    expect(percentIn('30% or maybe 40%')).toBeNull();
    expect(percentIn('100%')).toBeNull();
    expect(percentIn('12.5 per cent')).toBe(12.5);
  });

  it('keeps what the job puts in and how the rep wants a saving estimated only from the fixed lists, and holds both across readings', () => {
    const read = jobFromReading({ installs: ['LED Lighting', 'solar panels'], savingSource: 'web' }, REP, 1);
    expect(read?.installs).toEqual(['led lighting']);
    expect(read?.savingSource).toBe('web');
    expect(jobFromReading({ savingSource: 'a guess' }, REP, 1)).toBeNull();
    const kept = withJobFacts(read, { turn: 2, projectType: 'retrofit' });
    expect(kept.savingSource).toBe('web');
    expect(describeJob(kept)).toBe('a retrofit, LED lighting');
  });

  it('keeps the incumbent and the maker proposed only where the rep named them, and only a maker or a distributor', () => {
    const said = ["they're standardized on Eaton, I want to get Acuity in there"];
    const read = jobFromReading({ incumbent: { name: 'Eaton', kind: 'Maker' }, proposing: 'Acuity' }, said, 1);
    expect(read).toMatchObject({ incumbent: { name: 'Eaton', kind: 'maker' }, proposing: 'Acuity' });
    expect(describeJob(read)).toBe('on Eaton today, Acuity proposed');
    // a maker the model brought up, or a kind off the list, is not the customer's
    expect(jobFromReading({ incumbent: { name: 'Lutron', kind: 'maker' } }, said, 1)).toBeNull();
    expect(jobFromReading({ incumbent: { name: 'Eaton', kind: 'brand' } }, said, 1)).toBeNull();
    expect(jobFromReading({ incumbent: { name: 'GE', kind: 'maker' } }, said, 1)).toBeNull();
    expect(jobFromReading({ incumbent: { name: 'GE', kind: 'maker' } }, ['they run GE drives'], 1)?.incumbent?.name).toBe('GE');
    const rival = jobFromReading({ incumbent: { name: 'Crescent', kind: 'distributor' } }, ['they buy their lighting from Crescent'], 1);
    expect(describeJob(rival)).toBe('buying from Crescent');
    // the incumbent proposed in its own place says nothing new
    expect(jobFromReading({ incumbent: { name: 'Eaton', kind: 'maker' }, proposing: 'eaton' }, said, 1)?.proposing).toBeUndefined();
    // the rep's own side is not a maker to propose
    const against = ['How do I position us against Eaton at Williams Collective?'];
    expect(jobFromReading({ incumbent: { name: 'Eaton', kind: 'maker' }, proposing: 'us' }, against, 1)).toEqual({
      turn: 1,
      incumbent: { name: 'Eaton', kind: 'maker' },
    });
    const kept = withJobFacts(read, { turn: 2, projectType: 'retrofit' });
    expect(kept).toMatchObject({ incumbent: { name: 'Eaton', kind: 'maker' }, proposing: 'Acuity', projectType: 'retrofit' });
  });

  it('takes nothing from a reading that is not an object', () => {
    expect(jobFromReading(null, REP, 1)).toBeNull();
    expect(jobFromReading('retrofit', REP, 1)).toBeNull();
    expect(jobFromReading([], REP, 1)).toBeNull();
  });
});

describe('keeping the job across readings', () => {
  it('lets a correction replace a field and keeps what the reading left out', () => {
    const first = jobFromReading(
      { projectType: 'retrofit', figures: [{ kind: 'project cost', said: '$60,000' }] },
      ['retrofit, $60,000'],
      1,
    )!;
    const second = jobFromReading(
      { projectType: 'new construction', priorities: ['energy'] },
      ['actually new construction, energy is the worry'],
      4,
    )!;
    const merged = withJobFacts(first, second);
    expect(merged).toMatchObject({ projectType: 'new construction', priorities: ['energy'], turn: 4 });
    expect(merged.figures).toEqual([{ kind: 'project cost', amount: 60000, said: '$60,000' }]);
  });

  it('says the job back in plain words', () => {
    const facts = jobFromReading(
      {
        projectType: 'retrofit',
        vertical: 'data center',
        size: { said: '120 fixtures', unit: 'fixtures' },
        figures: [{ kind: 'project cost', said: '$60,000' }],
      },
      ['a retrofit in a data center, 120 fixtures, $60,000'],
      1,
    );
    expect(describeJob(facts)).toBe('a retrofit in a data center, 120 fixtures, a project cost of $60,000');
    expect(describeJob(null)).toBeNull();
  });
});

class Reading implements Pick<LlmProvider, 'memoryNote'> {
  seen: MemoryNoteInput[] = [];
  constructor(private readonly job: unknown) {}
  async memoryNote(input: MemoryNoteInput): Promise<MemoryReading> {
    this.seen.push(input);
    return { note: 'They are preparing a visit to Williams Collective.', job: this.job };
  }
}

describe('the job read with the conversation note', () => {
  const scope = scopeFromToken('dana');

  function threeTurns(custId: number | null, rep: string): ReturnType<typeof freshState> {
    const state = freshState('job', scope);
    state.turnNotes = [1, 2, 3].map((turn) => ({
      turn,
      asked: turn === 3 ? rep : 'how are they doing?',
      got: 'a briefing',
      custId,
      account: custId ? 'Williams Collective' : null,
      said: 'Their sales were $247,000.',
    }));
    state.turnNo = 3;
    return state;
  }

  it('keeps the checked job under the account, from the same call as the note', async () => {
    const state = threeTurns(101, 'they are doing a retrofit and the project is $60,000');
    const llm = new Reading({ projectType: 'retrofit', figures: [{ kind: 'project cost', said: '$60,000' }] });
    expect(await refreshNote(llm as unknown as LlmProvider, state)).toBe(true);
    expect(jobFor(state, 101)).toMatchObject({ projectType: 'retrofit', figures: [{ amount: 60000 }] });
    expect(state.memoryNote?.text).toBe('They are preparing a visit to Williams Collective.');
  });

  it('never keeps an amount the model took from what Nudge said', async () => {
    const state = threeTurns(101, 'what should I lead with?');
    const llm = new Reading({ figures: [{ kind: 'project cost', said: '$247,000' }] });
    await refreshNote(llm as unknown as LlmProvider, state);
    expect(jobFor(state, 101)).toBeNull();
  });

  it('hands the job so far to the next reading, since the call only sees the turns since the last note', async () => {
    const state = threeTurns(101, 'zip is 60540');
    await refreshNote(new Reading({ zip: '60540' }) as unknown as LlmProvider, state);
    state.turnNotes = [
      ...(state.turnNotes ?? []),
      ...[4, 5, 6].map((turn) => ({ turn, asked: 'and margin?', got: 'margin', custId: 101, account: 'Williams Collective', said: '' })),
    ];
    const next = new Reading(null);
    await refreshNote(next as unknown as LlmProvider, state);
    expect(next.seen[0].job).toMatchObject({ zip: '60540' });
    expect(jobFor(state, 101)?.zip).toBe('60540');
  });

  it('applies a job described before any account to the account named next', () => {
    const state = freshState('job', scope);
    state.jobFacts = { none: { projectType: 'retrofit', turn: 1 }, '101': { zip: '60540', turn: 2 } };
    expect(jobFor(state, 101)).toMatchObject({ projectType: 'retrofit', zip: '60540' });
    expect(jobFor(state, 202)).toMatchObject({ projectType: 'retrofit' });
  });

  it('survives a restart through the saved state', () => {
    const state = freshState('job', scope);
    state.jobFacts = { '101': { vertical: 'food and beverage', environments: ['washdown'], turn: 1 } };
    const restored = stateFromSaved(stateToSave(state), 'job', scope);
    expect(jobFor(restored!, 101)).toMatchObject({ vertical: 'food and beverage', environments: ['washdown'] });
  });

  it('asks for the job in the note call and keeps the note free of figures', () => {
    expect(MEMORY_NOTE_BRIEF).toContain('"job"');
    expect(MEMORY_NOTE_BRIEF).toContain('In the note, never write a number');
  });
});

class Readings implements Pick<LlmProvider, 'memoryNote'> {
  calls = 0;
  constructor(private readonly jobs: unknown[]) {}
  async memoryNote(): Promise<MemoryReading> {
    const job = this.jobs[Math.min(this.calls, this.jobs.length - 1)];
    this.calls += 1;
    return { note: 'A lighting retrofit at Dynalectric.', job };
  }
}

describe('reading the job again when it leaves out what the rep just said', () => {
  const scope = scopeFromToken('dana');
  const B11 =
    'The job is a lighting control retrofit, about $50,000 installed, and the site spends about $30,000 a year on lighting. What is the payback?';
  const cost = { kind: 'project cost', said: 'about $50,000 installed' };
  const spend = { kind: 'annual energy spend', said: 'about $30,000 a year on lighting' };

  it('takes the second reading when the first left out the energy spend', async () => {
    const llm = new Readings([{ figures: [cost] }, { figures: [cost, spend] }]);
    const job = await jobNow(llm as unknown as LlmProvider, freshState('b11', scope), 7, B11);
    expect(llm.calls).toBe(2);
    expect(job?.figures?.map((f) => f.amount)).toEqual([50000, 30000]);
  });

  it('reads once when every amount and the saving are placed', async () => {
    const llm = new Readings([{ figures: [cost, spend], saving: { said: '30%' } }]);
    await jobNow(llm as unknown as LlmProvider, freshState('b11', scope), 7, `${B11} Assume 30%.`);
    expect(llm.calls).toBe(1);
  });

  it('keeps the first reading when the second does no better, and asks no third time', async () => {
    const llm = new Readings([{ figures: [cost] }, { projectType: 'retrofit' }]);
    const job = await jobNow(llm as unknown as LlmProvider, freshState('b11', scope), 7, B11);
    expect(llm.calls).toBe(2);
    expect(job?.figures?.map((f) => f.amount)).toEqual([50000]);
  });

  it('reads again for a size said inside a what-if that the first reading left out', async () => {
    const asked = 'If I was looking at a 20,000 square foot commercial office, roughly how much would I spend on lighting control?';
    const llm = new Readings([
      { vertical: 'commercial office' },
      { vertical: 'commercial office', size: { said: '20,000 square foot', unit: 'sq ft' } },
    ]);
    const job = await jobNow(llm as unknown as LlmProvider, freshState('a08', scope), 7, asked);
    expect(llm.calls).toBe(2);
    expect(job?.size?.amount).toBe(20000);
  });

  it('reads once when the size said is already held', async () => {
    const llm = new Readings([{ vertical: 'commercial office', size: { said: '20,000 square foot', unit: 'sq ft' } }]);
    await jobNow(llm as unknown as LlmProvider, freshState('a08', scope), 7, 'It is a 20,000 square foot office.');
    expect(llm.calls).toBe(1);
  });

  it('reads again for a saving the reading filed somewhere it does not count', async () => {
    const llm = new Readings([
      { figures: [cost, spend, { kind: 'saving', said: '30%' }] },
      { figures: [cost, spend], saving: { said: '30%' } },
    ]);
    const job = await jobNow(llm as unknown as LlmProvider, freshState('b11', scope), 7, `${B11} Assume 30%.`);
    expect(llm.calls).toBe(2);
    expect(job?.saving?.percent).toBe(30);
  });
});

describe('the playbook for a customer', () => {
  it('maps their customer types onto the selling guide playbooks', () => {
    expect(playbookFor('Industrial')?.id).toBe('industrial');
    expect(playbookFor('MRO')?.id).toBe('industrial');
    expect(playbookFor('OEM')?.id).toBe('oem');
    expect(playbookFor('Retrofitter')?.id).toBe('contractor');
    expect(playbookFor('Developer')?.id).toBe('building-owner');
    expect(playbookFor('Branch')).toBeNull();
    expect(playbookFor(null)).toBeNull();
  });

  it('reads a type however their data spaces or doubles it', () => {
    expect(playbookFor('Asssembly  Plant')?.id).toBe('industrial');
    expect(playbookFor(' assembly plant ')?.id).toBe('industrial');
  });

  it('marks the two playbooks not in the selling guide as provisional', () => {
    expect(playbookFor('Engineering')?.provisional).toBe(true);
    expect(playbookFor('Government')?.provisional).toBe(true);
    expect(playbookFor('Contractor')?.provisional).toBeUndefined();
  });

  it('lets the building the job is in outrank the customer type, and leaves a building with no playbook to the type', () => {
    expect(playbookFor('Contractor', 'data center')?.id).toBe('data-center');
    expect(playbookFor('OEM', 'food and beverage')?.id).toBe('food-and-beverage');
    expect(playbookFor('OEM', 'commercial office')?.id).toBe('building-owner');
    expect(playbookFor('Contractor', 'commercial office')?.angle).toBe(
      'Lead with what it saves to run the building and how fast it pays back.',
    );
    expect(playbookFor('Contractor', 'warehouse')?.id).toBe('contractor');
  });
});
