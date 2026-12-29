import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  ABOUT_ANSWERS,
  ABOUT_FALLBACK,
  ABOUT_GREETING,
  aboutPickFrom,
  GREETING,
  mightBeAboutTheProduct,
  withoutTheDistributor,
} from '@nudge/shared';
import type { AboutEntry } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// Nudge answers what Data Whispers is, what Nudge is and what it can do, from the supplied FAQ

const dana = scopeFromToken('dana');

// built from code points so this file does not trip the house check on the characters it looks for
const LONG_DASHES = [String.fromCharCode(0x2013), String.fromCharCode(0x2014)];

const entry = (id: number): string => ABOUT_ANSWERS.find((e) => e.id === id)?.answer ?? '';

describe('the FAQ as it was supplied', () => {
  it('holds every numbered entry, each with an answer and no long dash', () => {
    expect(ABOUT_ANSWERS).toHaveLength(73);
    for (const e of ABOUT_ANSWERS) {
      expect(e.answer.length, e.question).toBeGreaterThan(0);
      for (const dash of LONG_DASHES) expect(e.answer.includes(dash), e.question).toBe(false);
    }
  });

  it('keeps a list as a list', () => {
    expect(entry(14)).toContain('- Declining customer sales\n- Declining product categories');
  });
});

describe('a question about the product itself', () => {
  it('is answered with the approved words', async () => {
    const r = await pipeline().run(randomUUID(), dana, 'What is Data Whispers?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toBe(entry(1));
    expect(r.tool).toBeNull();
  });

  it('gets the FAQ fallback when it names Data Whispers and matches nothing', async () => {
    class Nothing extends FakeLlmProvider {
      override async pickAbout(): Promise<null> {
        return null;
      }
    }
    const r = await pipeline({ llm: new Nothing() }).run(randomUUID(), dana, 'Does Data Whispers run on Linux servers?', 'c2');
    expect(r.answer?.written).toBe(ABOUT_FALLBACK);
  });

  it('is picked without the rep naming their own company, which a picker can read as an account', async () => {
    // with the rep's own company left in, a picker reads it as an account and picks nothing, leaving a web search to describe Nudge
    class OwnNameIsAnAccount extends FakeLlmProvider {
      override async pickAbout(question: string): Promise<AboutEntry | null> {
        return /demo electric supply/i.test(question) ? null : (ABOUT_ANSWERS.find((e) => e.id === 10) ?? null);
      }
    }
    const r = await pipeline({ llm: new OwnNameIsAnAccount() }).run(
      randomUUID(),
      dana,
      'Explain what Nudge can do for a Demo Electric Supply sales representative.',
      'c3',
    );
    expect(r.answer?.written).toBe(entry(10));
  });
});

describe('a hello that names Nudge', () => {
  it('is answered with a hello, not the FAQ entry a picker would choose for the name', async () => {
    let asked = 0;
    class PicksWhoIsNudge extends FakeLlmProvider {
      override async pickAbout(): Promise<AboutEntry | null> {
        asked += 1;
        return ABOUT_ANSWERS.find((e) => e.id === 3) ?? null;
      }
    }
    for (const said of ['Hello nudge', 'hello nudge']) {
      const r = await pipeline({ llm: new PicksWhoIsNudge() }).run(randomUUID(), dana, said, 'c4');
      expect(r.outcome, said).toBe('answered');
      expect(r.answer?.written, said).toBe(GREETING);
      expect(r.llmCalls, said).toEqual([]);
    }
    expect(asked).toBe(0);
  });
});

describe('their own company taken out of the words', () => {
  it('removes the whole name and its possessive, and nothing looser', () => {
    expect(withoutTheDistributor('What can Nudge do for a United Electric Supply rep?', 'UNITED ELECTRIC SUPPLY')).toBe(
      'What can Nudge do for a rep?',
    );
    expect(withoutTheDistributor("United Electric Supply's reps", 'United Electric Supply')).toBe('reps');
    expect(withoutTheDistributor('UNITED ELECTRICAL SE is a customer', 'United Electric Supply')).toBe(
      'UNITED ELECTRICAL SE is a customer',
    );
    expect(withoutTheDistributor('anything', null)).toBe('anything');
  });
});

describe('what is never sent to the FAQ', () => {
  it('leaves an account question alone even when it says whispers', () => {
    expect(mightBeAboutTheProduct('what are their pricing whispers')).toBe(false);
    expect(mightBeAboutTheProduct('what were sales last month for Williams Collective')).toBe(false);
  });

  it('leaves a kind of whispers on a company alone', () => {
    expect(mightBeAboutTheProduct('give me data whisper briefing on Lywood electric inc')).toBe(false);
    expect(mightBeAboutTheProduct('No, i mean to request a data whispers briefing on lywood electric in')).toBe(false);
    expect(mightBeAboutTheProduct('pricing whispers for Knight Systems')).toBe(false);
    expect(mightBeAboutTheProduct('what is a data whispers briefing')).toBe(true);
    expect(mightBeAboutTheProduct('how are data whispers briefings built from my data')).toBe(true);
  });

  it('reads back only an id that is on the list', () => {
    expect(aboutPickFrom('{"id": 3}')).toMatchObject({ question: 'Who is Nudge?' });
    expect(aboutPickFrom('{"id": "greeting"}')).toBe(ABOUT_GREETING);
    expect(aboutPickFrom('{"id": 999}')).toBeNull();
    expect(aboutPickFrom('{"id": null}')).toBeNull();
    expect(aboutPickFrom('not json')).toBeNull();
  });
});
