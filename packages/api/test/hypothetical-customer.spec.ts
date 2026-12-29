import { describe, expect, it } from 'vitest';
import { askedAboutNobodyNamed, CLARIFY_LIMIT, NEEDS_AN_ACCOUNT } from '@nudge/shared';

// a question about a customer nobody has named must not be met with "Which customer would you like?" turn after turn

// the wording exactly as typed
const BLOCKED = [
  'My customer says their maintenance team is replacing too many motors. What should I investigate?',
  'My customer is adding another production line. What should I ask about?',
  'My machine builder says customers want better diagnostics. What should I recommend?',
  'A potential customer cannot find enough maintenance technicians. What products should I discuss?',
  'A potential customer buys motors from us but almost no automation. Where should I expand?',
  'A contractor buys wire, conduit and fittings from us. What should I sell them next?',
  'A potential customer buys PLCs and HMIs from us. What else should they be buying?',
  'A potential customer buys VFDs from us. What should I attach to the drive sale?',
];

// three that already answer, which name a kind of plant and no party to a sale
const ANSWERED = [
  'I am visiting a food processing plant that has frequent production stoppages. What should I ask them about?',
  'A manufacturer wants to reduce energy costs. Where should I look first?',
  'A warehouse says maintenance costs keep increasing. What should I investigate?',
];

// one that answers on one run and asks which account on another, since the same wording does not route the same way twice
const THE_UNSTABLE_ONE = 'A plant manager tells me downtime is their biggest problem. What is my first question?';

// the questions this must never touch, because they are about a real account and asking which one is the right thing to do
const REAL_ACCOUNT_QUESTIONS = [
  'what were their sales last month',
  'brief me on Williams Collective',
  'what is the margin on AMADA MARVEL INC',
  'which of my accounts is declining fastest',
  'what should I lead with on Hidalgo',
  // the book questions, which name no one account on purpose and have their own answer
  'list my customers',
  'show me my accounts',
];

describe('a customer nobody has named', () => {
  it('spots every one that was asked back', () => {
    for (const q of BLOCKED) expect(askedAboutNobodyNamed(q), q).toBe(true);
  });

  // these already answered, and the point of the reader is the ones that did not
  it('is not needed for the ones that already answered', () => {
    for (const q of ANSWERED) expect(askedAboutNobodyNamed(q), q).toBe(false);
  });

  // it answers on one run and asks which account on another, so the guard is what makes it the same answer twice
  it('covers the person at a customer as well as the customer', () => {
    expect(askedAboutNobodyNamed(THE_UNSTABLE_ONE)).toBe(true);
    expect(askedAboutNobodyNamed('the maintenance manager says they keep replacing motors')).toBe(true);
  });

  it('leaves a question about a real account alone', () => {
    for (const q of REAL_ACCOUNT_QUESTIONS) expect(askedAboutNobodyNamed(q), q).toBe(false);
  });

  // the guard only fires where nothing has been named and nothing is in play, so a rep mid-conversation is unaffected
  it('is only half the test, since the intent has to need an account and none may be in play', () => {
    expect(NEEDS_AN_ACCOUNT.has('recommendation')).toBe(true);
    expect(NEEDS_AN_ACCOUNT.has('customer_briefing')).toBe(true);
    expect(NEEDS_AN_ACCOUNT.has('product_groups')).toBe(true);
    // these answer without one, so they never reach the question that looped
    expect(NEEDS_AN_ACCOUNT.has('industry_knowledge')).toBe(false);
    expect(NEEDS_AN_ACCOUNT.has('research')).toBe(false);
    expect(NEEDS_AN_ACCOUNT.has('unsupported_request')).toBe(false);
  });

  it('asks twice at most before it stops asking', () => {
    expect(CLARIFY_LIMIT).toBe(2);
  });
});
