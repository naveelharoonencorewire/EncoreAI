import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  asksAboutPriceObjection,
  asksForWhispersOfNoKind,
  asksHowToWork,
  HOW_TO_NOTE,
  mightBeAboutTheProduct,
  OBJECTION_NOTE,
} from '@nudge/shared';
import type { CallPrepDraft, Classification, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { CallPrepInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';
import { biggestGapFirst } from '../src/tools/recommendation-tools';

// a rep asking how to work an account wants steps, and a customer saying the price is too high wants an answer to that, not where margin is short

class Routes extends FakeLlmProvider {
  constructor(private readonly intent: IntentName) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: this.intent,
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

class Writes extends FakeLlmProvider {
  seen: CallPrepInput[] = [];
  override async callPrep(input: CallPrepInput): Promise<CallPrepDraft> {
    this.seen.push(input);
    return {
      questions: ['Which items are they comparing, and against whose quote?'],
      actions: [
        'Point out that they already buy Lighting below their model price.',
        'Ask for the competing quote and compare it like for like.',
      ],
    };
  }
}

describe('how to work an account is read from the words', () => {
  it.each([
    "I've been struggling to get into Fuqua power, how do I work the account better",
    'How do I work the account?',
    'how should I approach Williams Collective',
    'how can I win over this customer',
  ])('asks how: %s', (text) => {
    expect(asksHowToWork(text)).toBe(true);
  });

  it.each(['How do I sell Power generation to this account', 'brief me on Williams Collective', 'how do I work out their margin'])(
    'leaves a question that is not how to work them: %s',
    (text) => {
      expect(asksHowToWork(text)).toBe(false);
    },
  );

  it('answers with steps from the briefing, not the briefing alone', async () => {
    const answerLlm = new Writes();
    const r = await pipeline({ classifierLlm: new Routes('customer_briefing'), answerLlm }).run(
      randomUUID(),
      scopeFromToken('dana'),
      "I've been struggling to get into Williams Collective, how do I work the account better",
      'c1',
    );
    expect(r.tool).toBe('GetCustomerBriefing');
    const w = r.answer?.written ?? '';
    expect(w).toContain('how to go about it');
    expect(w).toContain('### Steps');
    expect(w).toContain(HOW_TO_NOTE);
    expect(answerLlm.seen[0]?.how).toBe(true);
  });
});

describe('a price objection is read from the words', () => {
  it.each([
    'I just left gallegos industries they told me our prices are too high, how do I combat that?',
    'they say our pricing is not competitive',
    'they said they can get it cheaper elsewhere',
    'Williams Collective says we are too expensive',
  ])('is an objection: %s', (text) => {
    expect(asksAboutPriceObjection(text)).toBe(true);
  });

  it.each(['where is their pricing short', 'is their margin too low', 'what do accounts like them pay'])('is not: %s', (text) => {
    expect(asksAboutPriceObjection(text)).toBe(false);
  });

  it('leads with what to do, keeps the pricing lines beneath, and finishes with a question to ask', async () => {
    const answerLlm = new Writes();
    const r = await pipeline({ classifierLlm: new Routes('pricing_risk'), answerLlm }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'Williams Collective told me our prices are too high, how do I combat that?',
      'c1',
    );
    expect(r.tool).toBe('GetPricingRisk');
    const w = r.answer?.written ?? '';
    expect(w).toContain('answering "your prices are too high"');
    expect(w.indexOf('### What to do')).toBeLessThan(w.indexOf('### From their data'));
    expect(w).toContain('they already buy Lighting below their model price');
    expect(w).toContain('Ask them: "Which items are they comparing, and against whose quote?"');
    expect(w).toContain(OBJECTION_NOTE);
    expect(answerLlm.seen[0]?.objection).toBe(true);
  });

  it('answers the objection straight after the pricing list, rather than asking whether they want the list again', async () => {
    const p = pipeline({ classifierLlm: new Routes('pricing_risk'), answerLlm: new Writes() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'where is the pricing short for Williams Collective', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'they say our prices are too high', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('### What to do');
  });

  it('serves the plain pricing list when nobody pushed back', async () => {
    const r = await pipeline({ classifierLlm: new Routes('pricing_risk'), answerLlm: new Writes() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'where is the pricing short for Williams Collective',
      'c1',
    );
    expect(r.answer?.written ?? '').not.toContain('### What to do');
  });
});

describe('the groups they do not buy', () => {
  it('put first the group their briefing calls the largest opportunity', () => {
    const texts = [
      'Analysis suggests their largest opportunity is with PLC where they are buying approximately $197 less than we would anticipate.',
    ];
    expect(biggestGapFirst(['Drives', 'PLC', 'Fuses'], texts)).toEqual(['PLC', 'Drives', 'Fuses']);
  });

  it('keep their order when the briefing names none of them', () => {
    expect(biggestGapFirst(['Drives', 'PLC'], ['They buy 3 of the 19 product lines.'])).toEqual(['Drives', 'PLC']);
    expect(
      biggestGapFirst(['Drives', 'PLC'], ['their largest opportunity is with Lighting where they are buying approximately $5 less']),
    ).toEqual(['Drives', 'PLC']);
  });
});

describe('whispers asked for on an account', () => {
  it('are about the account, not the platform', () => {
    expect(mightBeAboutTheProduct('give me data whispers on dataone construction llc')).toBe(false);
    expect(mightBeAboutTheProduct('what is data whispers')).toBe(true);
    expect(asksForWhispersOfNoKind('give me data whispers on dataone construction llc')).toBe(true);
    expect(asksForWhispersOfNoKind('What are the pricing whispers for Williams Collective?')).toBe(false);
  });

  it('ask which kind when none is named, with the briefing and each kind the rep can see as the choices', async () => {
    const r = await pipeline({ classifierLlm: new Routes('customer_briefing') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'give me data whispers on Williams Collective',
      'c1',
    );
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Which whispers for Williams Collective: the briefing, or one kind?');
    expect(r.clarificationOptions[0]).toBe('Brief me on Williams Collective');
    expect(r.clarificationOptions).toContain('What are the pricing whispers for Williams Collective?');
    for (const option of r.clarificationOptions) expect(asksForWhispersOfNoKind(option)).toBe(false);
  });

  it('ask which kind after the briefing too, rather than asking whether they want the briefing again', async () => {
    const p = pipeline({ classifierLlm: new Routes('customer_briefing') });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'brief me on Williams Collective', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'give me data whispers on Williams Collective', 'c2');
    expect(r.clarificationQuestion).toBe('Which whispers for Williams Collective: the briefing, or one kind?');
  });
});
