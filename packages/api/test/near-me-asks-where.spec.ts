import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksWhereTheyAre, INDUSTRY_BRIEF, placeFromReply, TRADE_SEARCH_BRIEF, WHERE_ARE_YOU } from '@nudge/shared';
import type { Classification, IndustryDraft, WorkReading } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// "who sells it near me" depends on where the rep is, so the place is asked before anything is searched and the question is resumed with it

// the live model declines the question, as the trace of the turn shows
class Declines extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (!/\bsells\b/i.test(req.text)) return c;
    return { ...c, intent: 'unsupported_request', requiresClarification: false, clarificationQuestion: null, alsoAsked: [] };
  }
}

// and reads it as a work question, and the trade search is recorded rather than run
class Trade extends FakeLlmProvider {
  asked: string[] = [];
  async workReading(): Promise<WorkReading> {
    return 'work';
  }
  override async industry(question: string): Promise<IndustryDraft> {
    this.asked.push(question);
    return super.industry(question);
  }
}

function setup() {
  const trade = new Trade();
  const p = pipeline({ classifierLlm: new Declines(), answerLlm: trade });
  return { p, trade, session: randomUUID(), scope: scopeFromToken('dana') };
}

describe('a question that depends on where the rep is', () => {
  it.each([
    ['Who sells 200 amp electrical panels near me?', true],
    ['any distributors nearby that stock VFDs', true],
    ['who stocks Square D panels around here', true],
    ['where can I buy 200 amp panels locally', true],
    ['Who sells 200 amp panels near me in Augusta, GA?', false],
    ["Who sells 200 amp electrical panels near me? I'm in augusta.", false],
    ['who sells panels near me in ohio', false],
    ['who sells panels near me, zip 30901', false],
    ['What does a 200 amp panel cost?', false],
  ])('%s', (text, asks) => {
    expect(asksWhereTheyAre(text)).toBe(asks);
  });

  it.each([
    ['Augusta, GA', 'Augusta, GA'],
    ['30901', '30901'],
    ["I'm in Augusta", 'Augusta'],
    ['what are my top accounts?', null],
    ['never mind', null],
  ])('reads the reply %s as the place', (reply, place) => {
    expect(placeFromReply(reply)).toBe(place);
  });

  it('asks which town or ZIP before any search, then searches the question held with the place', async () => {
    const { p, trade, session, scope } = setup();
    const asked = await p.run(session, scope, 'Who sells 200 amp electrical panels near me?', 'c1');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe(WHERE_ARE_YOU);
    expect(asked.clarificationOptions).toEqual([]);
    expect(trade.asked).toEqual([]);
    const answered = await p.run(session, scope, 'Augusta, GA', 'c2');
    expect(answered.outcome).toBe('answered');
    expect(trade.asked).toHaveLength(1);
    expect(trade.asked[0]).toContain('200 amp electrical panels');
    expect(trade.asked[0]).toContain('Augusta, GA');
  });

  it('answers a new question asked instead of the place, and drops the one held', async () => {
    const { p, trade, session, scope } = setup();
    await p.run(session, scope, 'Who sells 200 amp electrical panels near me?', 'c1');
    const next = await p.run(session, scope, 'Which accounts have stopped buying?', 'c2');
    expect(next.clarificationQuestion).not.toBe(WHERE_ARE_YOU);
    expect(trade.asked).toEqual([]);
    const later = await p.run(session, scope, 'Augusta, GA', 'c3');
    expect(trade.asked.some((q) => q.includes('200 amp'))).toBe(false);
    expect(later.clarificationQuestion).not.toBe(WHERE_ARE_YOU);
  });
});

describe('the trade briefs', () => {
  it.each([
    ['search', TRADE_SEARCH_BRIEF],
    ['unsearched', INDUSTRY_BRIEF],
  ])(
    'the %s brief never assumes a place, may name suppliers commonly used, and asks the customer nothing for a question of the rep',
    (_, brief) => {
      expect(brief).toContain('Never assume where the rep is.');
      expect(brief).toContain('you may name the suppliers commonly used there, as "commonly used"');
      expect(brief).toContain('End each form once the question is answered, with no question for the customer and none for the rep');
    },
  );
});

// with the place given the live model read the question as research on the product, and a spec sheet came back naming no supplier there
class ResearchesTheProduct extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (!/\bbuy\b/i.test(req.text)) return c;
    const place = /\bI'm in\b/i.test(req.text);
    return {
      ...c,
      intent: place ? 'research' : 'industry_knowledge',
      researchSubject: place ? '200 amp breaker' : null,
      researchNeeds: place ? 'availability' : null,
      requiresClarification: false,
      clarificationQuestion: null,
      alsoAsked: [],
    };
  }
}

describe('where to buy, once the rep says where they are', () => {
  it('answers from the trade with the place, and searches no spec sheet', async () => {
    const trade = new Trade();
    const p = pipeline({ classifierLlm: new ResearchesTheProduct(), answerLlm: trade });
    const session = randomUUID();
    const scope = scopeFromToken('dana');
    const asked = await p.run(session, scope, 'Where can I buy a 200 amp breaker near me?', 'c1');
    expect(asked.clarificationQuestion).toBe(WHERE_ARE_YOU);
    const answered = await p.run(session, scope, 'Bolingbrook, IL', 'c2');
    expect(answered.spans?.some((s) => /answered from the trade/.test(s.detail ?? ''))).toBe(true);
    expect(trade.asked).toHaveLength(1);
    expect(trade.asked[0]).toContain('Bolingbrook, IL');
  });
});
