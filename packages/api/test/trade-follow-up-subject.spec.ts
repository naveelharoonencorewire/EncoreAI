import { describe, it, expect } from 'vitest';
import { EARLIER_ASKED_KEPT, rewriteBorrowed, standaloneFrom } from '@nudge/shared';
import type { IndustryDraft } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { StandaloneInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// "what would the savings be" after a question about lighting control in an office is not about downtime and scrap in industrial plants

class Trade extends FakeLlmProvider {
  readonly rewrites: StandaloneInput[] = [];
  readonly asked: string[] = [];
  constructor(
    private readonly rewrite: (i: StandaloneInput) => Promise<string> = async (i) =>
      `${i.question} (for lighting control in a commercial office)`,
  ) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    // the account question resolves the account, like the figures turns ahead of trade follow-ups, and everything else is the trade
    if (req.text.includes('Williams'))
      return {
        ...c,
        intent: 'customer_briefing',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
        alsoAsked: [],
      };
    return {
      ...c,
      intent: 'industry_knowledge',
      requiresClarification: false,
      entities: { ...c.entities, customerName: null },
      alsoAsked: [],
    };
  }

  override async industry(question: string): Promise<IndustryDraft> {
    this.asked.push(question);
    return super.industry(question);
  }

  async standalone(i: StandaloneInput): Promise<string> {
    this.rewrites.push(i);
    return this.rewrite(i);
  }
}

const FIRST = 'For Williams Collective, roughly what would lighting control cost in a 20,000 square foot commercial office?';
const FOLLOW = 'Well, what would the savings be?';

describe('a trade follow-up is asked with its subject', () => {
  it('asks the first question as it was put, with nothing earlier to read', async () => {
    const llm = new Trade();
    await pipeline({ llm }).run('s1', scopeFromToken('dana'), 'what does a lighting control system cost for an office?', 'c1');
    expect(llm.rewrites).toEqual([]);
    expect(llm.asked).toEqual(['what does a lighting control system cost for an office?']);
  });

  it('rewrites the follow-up against the earlier question, with the account taken out of what the rewrite reads', async () => {
    const llm = new Trade();
    const p = pipeline({ llm });
    await p.run('s2', scopeFromToken('dana'), FIRST, 'c1');
    await p.run('s2', scopeFromToken('dana'), FOLLOW, 'c2');
    expect(llm.rewrites).toHaveLength(1);
    expect(llm.rewrites[0].question).toBe(FOLLOW);
    expect(llm.rewrites[0].earlier).toHaveLength(1);
    expect(llm.rewrites[0].earlier[0]).toContain('lighting control');
    expect(llm.asked.at(-1)).toBe(`${FOLLOW} (for lighting control in a commercial office)`);
    expect(llm.rewrites[0].earlier[0]).not.toMatch(/Williams/);
  });

  it('takes an account name back out of what the rewrite hands over', async () => {
    const llm = new Trade(async (i) => `${i.question} for Williams Collective's offices`);
    const p = pipeline({ llm });
    await p.run('s3', scopeFromToken('dana'), FIRST, 'c1');
    await p.run('s3', scopeFromToken('dana'), FOLLOW, 'c2');
    expect(llm.asked.at(-1)).not.toMatch(/Williams/);
    expect(llm.asked.at(-1)).toContain('this customer');
  });

  it("asks the rep's own words when the rewrite fails", async () => {
    const llm = new Trade(async () => {
      throw new Error('openai 503');
    });
    const p = pipeline({ llm });
    await p.run('s4', scopeFromToken('dana'), FIRST, 'c1');
    const r = await p.run('s4', scopeFromToken('dana'), FOLLOW, 'c2');
    expect(r.outcome).toBe('answered');
    expect(llm.asked.at(-1)).toBe(FOLLOW);
  });

  it('reads only the last few questions', async () => {
    const llm = new Trade();
    const p = pipeline({ llm });
    for (let i = 0; i < EARLIER_ASKED_KEPT + 2; i++)
      await p.run('s5', scopeFromToken('dana'), `question ${i} about lighting control`, `c${i}`);
    expect(llm.rewrites.at(-1)?.earlier).toHaveLength(EARLIER_ASKED_KEPT);
    expect(llm.rewrites.at(-1)?.earlier.at(-1)).toContain(`question ${EARLIER_ASKED_KEPT}`);
  });
});

describe('what the rewrite hands back', () => {
  it('is the question itself when it comes back empty or grows into something else', () => {
    expect(standaloneFrom('', 'what would it save?')).toBe('what would it save?');
    expect(standaloneFrom('x'.repeat(2000), 'what would it save?')).toBe('what would it save?');
  });

  it('loses the quotes a model puts round it', () => {
    expect(standaloneFrom('"What would lighting control save in an office?"', 'what would it save?')).toBe(
      'What would lighting control save in an office?',
    );
  });

  // after three questions about drives, the rewrite can hand back the drive question before it
  it('is the question itself when the rewrite swapped it for an earlier one', () => {
    const asked = 'Customer buys fixtures and occupancy sensors.';
    expect(standaloneFrom('What complementary products should I recommend with VFDs?', asked)).toBe(asked);
  });

  // a rewrite can carry VFDs from the drive questions before it into a question that names its own subject
  it('takes nothing from earlier questions into one that carries its own subject', () => {
    const asked =
      'My customer buys fixtures and occupancy sensors. What categories are they missing, what products should I suggest, what should I ask, how should I position it, and what should I do next?';
    const earlier = [
      'VFD',
      'VFDs',
      'What should I ask a customer about VFDs?',
      'What complementary products should I recommend with VFDs?',
    ];
    expect(rewriteBorrowed(asked, asked.replace('position it', 'position VFDs'), earlier)).toBe(true);
    expect(rewriteBorrowed(asked, asked.replace('position it', 'position a VFD'), earlier)).toBe(true);
    expect(rewriteBorrowed(asked, asked, earlier)).toBe(false);
  });

  it('still lets a follow-up that points back take its subject from earlier', () => {
    expect(
      rewriteBorrowed('what would that system save them?', 'What would a Vive lighting control system save an office?', [
        'how long does it take to install a Vive system in an office?',
      ]),
    ).toBe(false);
    expect(
      rewriteBorrowed('how long would it last?', 'How long would a lighting control retrofit last in a 20,000 square foot office?', [
        'what would a lighting control retrofit cost for a 20,000 square foot office?',
      ]),
    ).toBe(false);
    expect(
      rewriteBorrowed('and what is the typical payback?', 'What is the typical payback for VFDs in a tire plant?', [
        'how do I sell VFDs into a tire plant',
      ]),
    ).toBe(false);
  });

  // both are long enough to count as carrying a subject, and throwing the rewrite away loses the thread
  it('lets a long question made of talk rather than a subject take one from earlier', () => {
    const drives = ['Are you familiar with drives? They want to talk to me about drives at the plant.'];
    const tenYearOld =
      'I have another question about that because I may be asked to explain how these things work. Can you give me a brief, you know, easy, like a 10-year-old would understand kind of explanation?';
    expect(
      rewriteBorrowed(
        tenYearOld,
        'Can you explain how a variable frequency drive works simply enough for a 10-year-old to understand?',
        drives,
      ),
    ).toBe(false);
    const book = ['What do you think Frank Hurtte, author of The New Sales Guy Project, might recommend I do on a first sales call?'];
    const blowhard = "So what do you think of that advice? Is he just a big blowhard, or does he know what he's talking about?";
    expect(
      rewriteBorrowed(
        blowhard,
        "Is Frank Hurtte's first sales call advice from The New Sales Guy Project sound, or is he a blowhard?",
        book,
      ),
    ).toBe(false);
  });

  // after lighting control for a commercial office, these came back answered for plants, scrap and compressed air
  it('keeps a rewrite that carries the setting or the product talked about into a long question naming no other product', () => {
    const office = [
      'They do a lot of commercial office buildings. Is there a leading product or manufacturer that I should take to that kind of environment?',
      'If I was looking at a 20,000 square foot commercial office, roughly how much money would I be spending on lighting control?',
    ];
    expect(
      rewriteBorrowed(
        'Can you give me an idea of what sort of financial benefit they could see if they installed a lighting control system?',
        'What financial benefit could a commercial office building see from installing a lighting control system?',
        office,
      ),
    ).toBe(false);
    expect(
      rewriteBorrowed(
        'Well, what would the savings be? What would be the financial plan for how to recover that investment?',
        'What would lighting control save in a 20,000 square foot commercial office, and how would the investment be recovered?',
        office,
      ),
    ).toBe(false);
    expect(
      rewriteBorrowed(
        'Is there any other operational efficiency or energy-saving aspects that I should be considering?',
        'Beyond lighting control, what other operational efficiency or energy-saving measures should a commercial office consider?',
        office,
      ),
    ).toBe(false);
  });

  it('keeps a rewrite that says the same thing another way', () => {
    const asked = 'Customer buys fixtures and occupancy sensors.';
    const rewrite = 'What categories are missing for a customer who buys fixtures and occupancy sensors?';
    expect(standaloneFrom(rewrite, asked)).toBe(rewrite);
    expect(standaloneFrom('And what about them?'.replace('them', 'Vive lighting controls in an office'), 'and what about them?')).toBe(
      'And what about Vive lighting controls in an office?',
    );
  });
});
