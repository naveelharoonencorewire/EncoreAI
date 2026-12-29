import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { memoryLines, noteTurns } from '@nudge/shared';
import type { ConversationState } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a spoken turn the voice model answers with no tool reaches no pipeline run, so its words are kept for the note and the job reading

const scope = scopeFromToken('dana');
const OFFICES = 'They do a lot of commercial office buildings.';

function voice(): { svc: RealtimeService; states: ConversationStateStore } {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const states = new ConversationStateStore();
  const svc = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    states,
  );
  return { svc, states };
}

const reps = (state: ConversationState | null | undefined): string[] => (state ? noteTurns(state).map((t) => t.rep) : []);

describe('what the rep says in a spoken turn with no tool call', () => {
  it('reaches the turns the job is read from', () => {
    const { svc, states } = voice();
    svc.noteUtterance(scope, 's1', 'user', OFFICES);
    svc.noteUtterance(scope, 's1', 'assistant', 'Got it, offices. What would you like to know?');
    expect(reps(states.peek('s1', scope))).toEqual([OFFICES]);
    expect(noteTurns(states.peek('s1', scope)!)[0].nudge).toContain('Got it');
  });

  it('is among the earlier turns the router and the answer writer are told of', () => {
    const { svc, states } = voice();
    svc.noteUtterance(scope, 's1', 'user', OFFICES);
    svc.noteUtterance(scope, 's1', 'assistant', 'Got it, offices.');
    const lines = memoryLines(states.peek('s1', scope) ?? null, true);
    expect(lines).toContain(`Rep: ${OFFICES}`);
    expect(lines.join('\n')).not.toContain('Got it');
    expect(states.peek('s1', scope)?.recentAsked).toEqual([OFFICES]);
  });

  it('is kept once, though the model says more than one line back', () => {
    const { svc, states } = voice();
    svc.noteUtterance(scope, 's1', 'user', OFFICES);
    svc.noteUtterance(scope, 's1', 'assistant', 'Got it.');
    svc.noteUtterance(scope, 's1', 'assistant', 'Anything else?');
    expect(reps(states.peek('s1', scope))).toEqual([OFFICES]);
  });

  it('comes after the answered turn it followed', async () => {
    const { svc, states } = voice();
    svc.noteUtterance(scope, 's1', 'user', 'How are Williams Collective doing?');
    await svc.executeToolCall(
      scope,
      {
        sessionId: 's1',
        callId: randomUUID(),
        name: 'GetRevenueSummary',
        arguments: { customerName: 'Williams Collective', focus: 'headline' },
      },
      randomUUID(),
    );
    svc.noteUtterance(scope, 's1', 'assistant', 'Williams Collective are up on last year.');
    svc.noteUtterance(scope, 's1', 'user', OFFICES);
    svc.noteUtterance(scope, 's1', 'assistant', 'Good to know.');
    const turns = reps(states.peek('s1', scope));
    expect(turns).toHaveLength(2);
    expect(turns[1]).toBe(OFFICES);
  });

  it('is left to the question held when the model asks which account', () => {
    const { svc, states } = voice();
    svc.noteUtterance(scope, 's1', 'user', 'What were their sales last year?');
    expect(svc.noteUtterance(scope, 's1', 'assistant', 'Which account do you mean?')).toBe(true);
    expect(states.peek('s1', scope)?.inPassing ?? []).toHaveLength(0);
  });

  it('is still read once the note was written at the turn it followed, and dropped once a later note has read it', () => {
    const state = {
      turnNo: 2,
      turnNotes: [{ turn: 2, asked: 'How are they doing?', got: 'their sales', custId: 1, account: 'A', said: 'Up.' }],
      inPassing: [{ turn: 2, rep: OFFICES, nudge: 'Got it.' }],
      memoryNote: { text: 'Working on A.', turn: 2, custId: 1 },
    } as unknown as ConversationState;
    expect(reps(state)).toEqual([OFFICES]);
    expect(reps({ ...state, memoryNote: { text: 'Working on A.', turn: 3, custId: 1 } })).toEqual([]);
  });
});
