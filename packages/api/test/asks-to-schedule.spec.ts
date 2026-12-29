import { describe, expect, it } from 'vitest';
import { asksToSchedule } from '@nudge/shared';
import { ROUTING } from '../eval/routing-cases';
import { SPOKEN_CASES } from '../eval/spoken-routing-cases';
import { GOLDEN } from '../eval/golden-cases';
import { VOICE_CASES } from '../eval/voice-cases';

// "my book" is how a rep names their accounts, and "remind me" opens a question as often as a reminder
const NOT_SCHEDULING = [
  'Which accounts in my book have not ordered this month?',
  'What is the biggest account in my book this year?',
  'Who in my book should I call this week?',
  'Remind me what they bought last quarter',
  'remind me who their buyer is',
  'How much did Williams Collective book this year?',
  'Cancel that, show me their top items instead',
  'Who should I call first in my book?',
  'book me their top items',
  'set up their pricing for me',
  'What are their purchase orders?',
];

const SCHEDULING = [
  'Schedule a follow-up next Tuesday',
  'schedual a call',
  'Schedule a call next Tuesday afternoon',
  'book a call tomorrow at 3:15 pm for 45 minutes',
  'set up a meeting with Williams Collective on Friday',
  'Arrange a visit to them next week',
  'book an appointment with Adkins Systems',
  'schedule a 30 minute call with them tomorrow',
  'schedule a follow up call with them',
  'Remind me tomorrow to call',
  'remind me to follow up with Williams Collective on Monday',
  'add this to my calendar',
  'reschedule my meeting with them',
  'show me my calendar',
];

const asked = (turn: string | { say: string }): string => (typeof turn === 'string' ? turn : turn.say);

describe('asksToSchedule', () => {
  it.each(NOT_SCHEDULING)('leaves "%s" to the pipeline', (text) => {
    expect(asksToSchedule(text)).toBe(false);
  });

  it.each(SCHEDULING)('drafts a calendar event for "%s"', (text) => {
    expect(asksToSchedule(text)).toBe(true);
  });

  it('takes only the meeting request from the routing, golden and voice sets', () => {
    const questions = [
      ...ROUTING.flatMap((c) => [c.text, ...(c.earlier ?? []).map((e) => e.asked)]),
      ...SPOKEN_CASES.map((c) => c.asked),
      ...GOLDEN.flatMap((c) => [c.text, ...(c.priorTurns ?? [])]),
      ...VOICE_CASES.flatMap((c) => c.turns.map(asked)),
    ];
    expect(questions.length).toBeGreaterThan(250);
    expect(questions.filter(asksToSchedule)).toEqual(['Book a meeting with Williams Collective']);
  });
});
