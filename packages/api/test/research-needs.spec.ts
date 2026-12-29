import { describe, expect, it } from 'vitest';
import { asksOurSupply, correctedNeeds, subjectWasSaid, UNCONFIRMED_LINE } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import { researchAnswer } from '../src/research/research-answer';

const NOW = new Date('2026-09-14T12:00:00.000Z');

function makerPage(): ResearchFinding {
  return {
    claim: 'Lutron Athena reports energy use across a building.',
    tier: 'manufacturer',
    sourceName: 'Lutron',
    url: 'https://www.lutron.com/athena',
    publishedAt: null,
    fetchedAt: NOW.toISOString(),
  };
}

describe('asking what a maker makes is not asking whether it can be supplied', () => {
  it('reads a product-existence question as a question about the product', () => {
    // asked as availability this is refused off Lutron's own site, and as technical it sources
    expect(correctedNeeds('availability', 'do Lutron make an energy management system')).toBe('technical');
    expect(correctedNeeds('availability', 'does Schneider produce a 20 amp breaker')).toBe('technical');
    expect(correctedNeeds('availability', 'what does Acuity offer for warehouse lighting')).toBe('technical');
  });

  it("leaves a question about the distributor's own supply alone", () => {
    for (const q of [
      'do we carry Lutron',
      'can we supply the Athena system',
      'do we stock a 20 amp breaker',
      'what is the lead time on a QO120',
      'are we authorised to sell Lutron',
    ]) {
      expect(correctedNeeds('availability', q)).toBe('availability');
    }
  });

  it('reads a question that says nothing either way as being about the thing', () => {
    // read as supply, an install-time question has its timing claim refused, so the default is the thing itself
    expect(correctedNeeds('availability', 'the Athena system')).toBe('technical');
  });

  it('never touches the other three needs', () => {
    expect(correctedNeeds('technical', 'do Lutron make an energy management system')).toBe('technical');
    expect(correctedNeeds('background', 'do we carry Lutron')).toBe('background');
    expect(correctedNeeds('people', 'who makes the buying decision')).toBe('people');
  });

  it('knows a first person question is about this business', () => {
    expect(asksOurSupply('can we get hold of one')).toBe(true);
    expect(asksOurSupply('do Lutron make one')).toBe(false);
  });

  it('still tells the rep to confirm the line, even though it searched as a product question', () => {
    // the tier rule is untouched: nothing published settles supply, so the caveat survives the reclassification
    const a = researchAnswer({
      subject: 'Lutron',
      needs: 'technical',
      askedAboutSupply: true,
      findings: [makerPage()],
      now: NOW,
    });
    expect(a.spoken).toContain('energy use');
    expect(a.spoken).toContain(UNCONFIRMED_LINE);
  });

  it('does not add that caveat to an ordinary product question', () => {
    const a = researchAnswer({ subject: 'Lutron', needs: 'technical', findings: [makerPage()], now: NOW });
    expect(a.spoken).not.toContain(UNCONFIRMED_LINE);
  });

  it('still owes the caveat when a supply question found sources it could not quote', () => {
    const unusable: ResearchFinding = { ...makerPage(), tier: 'unknown', url: 'https://somewhere.example.com/page' };
    const a = researchAnswer({ subject: 'Lutron', needs: 'technical', askedAboutSupply: true, findings: [unusable], now: NOW });
    expect(a.spoken).toContain(UNCONFIRMED_LINE);
  });

  it('says nothing about confirming a line when nothing at all was found', () => {
    // there is no option to present, so the caveat would be answering a question the rep did not get an answer to
    const a = researchAnswer({ subject: 'Lutron', needs: 'technical', askedAboutSupply: true, findings: [], now: NOW });
    expect(a.spoken).not.toContain(UNCONFIRMED_LINE);
  });
});

// "how long does it take to install a Vive system" searched as availability gets its timing claim refused
describe('availability survives only where the question is about supply', () => {
  it('reads an install-time question as a question about the product', () => {
    expect(correctedNeeds('availability', 'how long does it take to install a Vive system')).toBe('technical');
  });

  it('reads any other question about the thing as a question about the thing', () => {
    for (const asked of [
      'what is the warranty on a Hoffman enclosure',
      'what voltage does the Schneider QO120 run at',
      'is the Panduit PLT1M-M0 UL listed',
      'how big is a Hammond SP1500MQMJ',
    ]) {
      expect(correctedNeeds('availability', asked), asked).toBe('technical');
    }
  });

  it('leaves a genuine supply question alone, which is the one nothing published settles', () => {
    for (const asked of [
      'can we get a Square D breaker by Friday',
      'do we carry that line',
      'what is the lead time on a Hoffman enclosure',
      'are we an authorised distributor for Lutron',
      'is it available',
    ]) {
      expect(correctedNeeds('availability', asked), asked).toBe('availability');
    }
  });

  it('never touches a need that was not availability in the first place', () => {
    for (const needs of ['technical', 'background', 'people'] as const) {
      expect(correctedNeeds(needs, 'can we get one by Friday')).toBe(needs);
    }
  });
});

// the rep says "Tell me about Charter Steel", the model can send Charleston Steel, and a company nobody named is read out as the answer
describe('the subject the model supplies has to be a name the rep actually said', () => {
  it('spots a company the rep never named', () => {
    expect(subjectWasSaid('Charleston Steel', 'Tell me about Charter Steel.')).toBe(false);
  });

  it('passes every subject that is a name the rep said', () => {
    const pairs: Array<[string, string]> = [
      ['I-AUTOMATION', 'What is happening at iAutomation?'],
      ['Panduit PLT1M-M0', 'What is the warranty on a Panduit PLT1M-M0?'],
      ['Vive system', 'How long does it take to install a Vive system?'],
      ['Hoffman enclosure', 'What is the warranty on a Hoffman enclosure?'],
      ['Lutron', 'Do Lutron make an energy management system?'],
      ['Square D breaker', 'Can we get a Square D breaker by Friday?'],
    ];
    for (const [subject, asked] of pairs) {
      expect(subjectWasSaid(subject, asked), `${subject} / ${asked}`).toBe(true);
    }
  });

  it('says nothing either way when the rep words were not captured', () => {
    expect(subjectWasSaid('Charleston Steel', '')).toBe(true);
  });

  it('ignores short words, since a prefix like ABB or SIEM is not a name to check', () => {
    expect(subjectWasSaid('ABB', 'what is the rating on that breaker')).toBe(true);
  });
});

// a lookup must not ask the same clarifying question again once the rep has answered it
describe('a subject that qualifies what the rep said is not a subject the model made up', () => {
  it('takes the maker put in front of the product name', () => {
    expect(subjectWasSaid('Lutron Vive', 'Look up Vive.')).toBe(true);
  });

  it('takes a bare yes as the answer to the question it just asked', () => {
    expect(subjectWasSaid('Lutron Vive', 'Yes.')).toBe(true);
    expect(subjectWasSaid('Lutron Vive', 'Yes, that one')).toBe(true);
  });

  // the registered name has to pass, or the check could only run where nothing was resolved
  it('takes the name their own records carry over the one the rep said', () => {
    expect(subjectWasSaid('CHARTER STEEL DIVISION', 'Tell me about Charter Steel.')).toBe(true);
  });

  // the fault the whole check exists for, and it has to survive every one of the above
  it('still refuses a name that starts like the one they said and is not it', () => {
    expect(subjectWasSaid('Charleston Steel', 'Tell me about Charter Steel.')).toBe(false);
    expect(subjectWasSaid('Charleston Steel Division', 'Tell me about Charter Steel.')).toBe(false);
  });

  it('still refuses a subject with nothing of theirs in it at all', () => {
    expect(subjectWasSaid('Mercury Marine', 'what is happening with them at the moment')).toBe(false);
  });
});
