import { describe, it, expect } from 'vitest';
import { STARTER_COUNT, suggestionsFor, WHAT_NUDGE_CAN_DO } from '@nudge/shared';

// three questions on an empty conversation: what Nudge can do for a rep who has never asked anything, and their own recent accounts for one who has

const book = ['DYNALECTRIC COMPANY', 'AMAZON AWS', 'J.E. RICHARDS INC.', 'POWER SOLUTIONS LLC'];

describe('a rep who has never asked anything', () => {
  const s = suggestionsFor([], book, 'DYNALECTRIC COMPANY');

  it('is offered what Nudge can do first, and three questions in all', () => {
    expect(s.firstVisit).toBe(true);
    expect(s.questions[0]).toBe(WHAT_NUDGE_CAN_DO);
    expect(s.questions).toHaveLength(STARTER_COUNT);
  });

  it('names an account they hold when there is one to name', () => {
    expect(s.questions).toContain('Brief me on DYNALECTRIC COMPANY before my meeting');
  });
});

describe('a rep coming back', () => {
  it('is offered the accounts they last asked about, newest first, from an angle they have not asked yet', () => {
    const s = suggestionsFor(
      ['Brief me on Amazon AWS before my meeting', 'what were J.E. Richards sales last year'],
      book,
      'DYNALECTRIC COMPANY',
    );
    expect(s.firstVisit).toBe(false);
    expect(s.questions).toHaveLength(STARTER_COUNT);
    expect(s.questions[0]).toBe('What has AMAZON AWS stopped buying?');
    expect(s.questions[1]).toContain('J.E. RICHARDS INC.');
    expect(s.questions).not.toContain(WHAT_NUDGE_CAN_DO);
  });

  it('reads an account written without its company suffix', () => {
    const s = suggestionsFor(['how many orders has power solutions placed'], book, null);
    expect(s.questions[0]).toContain('POWER SOLUTIONS LLC');
  });

  it('fills from the whole book when their history names no account of theirs', () => {
    const s = suggestionsFor(['What is Siemens Q120?'], book, null);
    expect(s.questions).toHaveLength(STARTER_COUNT);
    expect(s.questions[0]).toBe('Which of my accounts are falling?');
  });

  it('never offers a whole book question they have just asked', () => {
    const s = suggestionsFor(['Which of my accounts are falling?'], book, null);
    expect(s.questions[0]).not.toBe('Which of my accounts are falling?');
  });
});
