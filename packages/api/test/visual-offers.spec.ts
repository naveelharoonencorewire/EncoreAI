import { describe, expect, it } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { spokenApp } from './support/spoken-app';

const scope = scopeFromToken('dana');
const question = 'Show monthly sales for Williams Collective';
const offer = 'Would you like to see a visual of these results?';
const setup = () => spokenApp(new InMemoryThreadRepository(), scope);

describe('optional visual offers', () => {
  it.each(['Yeah.', 'Yes, I would.', 'Yes, please.'])('accepts the offered chart using its exact data: %s', async (words) => {
    const app = setup();
    const session = await app.voice.session(scope, { conversationId: 'offer' });
    const first = await app.call(session.sessionId, question);
    expect(first.chart).toBeUndefined();
    expect(first.availableChart?.kind).toBe('line');
    expect(first.spoken).toContain(offer);
    await app.line(session.sessionId, 'user', words);
    const yes = await app.call(session.sessionId, words);
    expect(yes.chart).toEqual(first.availableChart);
    expect(yes.spoken).not.toContain(offer);
  });

  it('honors an actual spoken offer for the current chart even when the server suppressed a repeated offer', async () => {
    const app = setup();
    const session = await app.voice.session(scope, { conversationId: 'repeat-spoken' });
    await app.say(session.sessionId, question);
    await app.line(session.sessionId, 'user', question);
    const repeated = await app.call(session.sessionId, question);
    expect(repeated.spoken).not.toContain(offer);
    await app.line(session.sessionId, 'assistant', `${repeated.spoken} ${offer}`);
    await app.line(session.sessionId, 'user', 'Yes.');
    expect((await app.call(session.sessionId, 'Yes.')).chart).toEqual(repeated.availableChart);
  });

  it('does not revive a chart after the conversation has moved to an answer with no chart', async () => {
    const app = setup();
    const session = await app.voice.session(scope, { conversationId: 'stale-spoken' });
    await app.say(session.sessionId, question);
    await app.say(session.sessionId, 'Hello', `Hello. ${offer}`);
    expect((await app.call(session.sessionId, 'Yes.')).chart).toBeUndefined();
  });

  it('offers only once per account and result type, including after a decline', async () => {
    const app = setup();
    expect((await app.call('repeat', question)).spoken).toContain(offer);
    await app.call('repeat', 'No thanks.');
    const repeated = await app.call('repeat', question);
    expect(repeated.availableChart).toBeDefined();
    expect(repeated.spoken).not.toContain(offer);
    expect((await app.call('repeat', 'What has Williams Collective stopped buying?')).spoken).toContain(offer);
    expect((await app.call('repeat', 'Show monthly sales for Hollis Partners')).spoken).toContain(offer);
  });

  it('keeps the offer when its original user transcript arrives after the tool result', async () => {
    const app = setup();
    const session = await app.voice.session(scope, { conversationId: 'late-transcript' });
    const first = await app.call(session.sessionId, question);
    await app.line(session.sessionId, 'user', question);
    expect((await app.call(session.sessionId, 'Yeah')).chart).toEqual(first.availableChart);
  });

  it('does not accept an old offer after a different question or in another user scope', async () => {
    const app = setup();
    await app.call('moved', question);
    const other = await app.call('moved', 'Yeah', { ...scope, userId: 'other', custIds: [] });
    expect(other.chart).toBeUndefined();
    await app.call('moved', 'Hello');
    expect((await app.call('moved', 'Yeah')).chart).toBeUndefined();
  });

  it.each(['No thanks.', 'Tell me about pumps'])(
    'cancels an offer without a tool call and keeps that cancellation after restart: %s',
    async (words) => {
      const repo = new InMemoryThreadRepository();
      const app = spokenApp(repo, scope);
      const session = await app.voice.session(scope, { conversationId: 'chat' });
      const first = await app.say(session.sessionId, question);
      expect(first.result.spoken).toContain(offer);
      await app.line(session.sessionId, 'user', words);
      const saved = await app.threads.latestState(first.threadId!, { tenantId: scope.tenantId, userId: scope.userId });
      expect(JSON.parse(saved!).state.pendingVisualOffer).toBe(false);
      const restarted = spokenApp(repo, scope);
      const next = await restarted.voice.session(scope, { conversationId: 'new-chat', threadId: first.threadId! });
      expect((await restarted.call(next.sessionId, 'Yeah')).chart).toBeUndefined();
    },
  );

  it.each(['What were the annual sales for Williams Collective?', 'Hello', 'Which account?'])(
    'does not offer a visual without a valid chart: %s',
    async (words) => {
      const result = await setup().call('plain', words);
      expect(result.availableChart).toBeUndefined();
      expect(result.spoken).not.toContain(offer);
    },
  );

  it('does not add an offer when a chart was explicitly requested', async () => {
    const result = await setup().call('explicit', `${question} as a chart`);
    expect(result.chart).toBeDefined();
    expect(result.availableChart).toBeUndefined();
    expect(result.spoken).not.toContain(offer);
  });

  it.each(['Show me a visual.', 'Yes.'])('serves a GPT Live chart through the message endpoint for "%s"', async (words) => {
    const app = setup();
    const live = (text: string, threadId?: string) =>
      app.text.message(scope, 'live', {
        sessionId: 'chat',
        threadId,
        text,
        spoken: true,
        liveSessionId: '00000000-0000-0000-0000-000000000001',
      });
    const first = await live(question);
    expect(first.answer?.chart).toBeUndefined();
    expect(first.answer?.availableChart?.kind).toBe('line');
    expect(first.answer?.spoken).toContain(offer);
    const second = await live(words, first.threadId);
    expect(second.answer?.chart).toEqual(first.answer?.availableChart);
    expect(second.answer?.spoken).not.toContain(offer);
    const saved = await app.threads.get(first.threadId, { tenantId: scope.tenantId, userId: scope.userId });
    expect(saved?.messages.at(-1)?.answer?.chart).toEqual(second.answer?.chart);
    expect((await live('Yes.', first.threadId)).answer?.chart).toBeUndefined();
  });

  // GPT Live ended its answer on an offer Nudge never made, as in the 17:48 and 18:34 microphone tests
  it.each([
    ['Would you like me to visualize those two periods?', "A chart isn't available"],
    ['Would you like me to show monthly sales for Williams Collective?', 'Williams Collective'],
  ])('answers a bare yes to GPT Live\'s own offer "%s" as what it offered', async (liveOffer, answered) => {
    const app = setup();
    const owner = { tenantId: scope.tenantId, userId: scope.userId };
    const live = (text: string, threadId?: string) =>
      app.text.message(scope, 'live', {
        sessionId: 'chat',
        threadId,
        text,
        spoken: true,
        liveSessionId: '00000000-0000-0000-0000-000000000001',
      });
    const first = await live('Hello');
    expect(await app.threads.saveLiveTranscript(first.threadId, first.messageId!, owner, `Hello there. ${liveOffer}`)).toBe(true);
    const yes = await live('Sure . I said sure', first.threadId);
    expect(`${yes.answer?.written ?? ''} ${yes.clarificationQuestion ?? ''}`).toContain(answered);
    expect(yes.spans.some((s) => s.detail?.includes("answers GPT Live's own offer"))).toBe(true);
  });

  it('explains when GPT Live has no chart to show', async () => {
    const result = await setup().text.message(scope, 'live', {
      sessionId: 'chat',
      text: 'Show me a visual.',
      spoken: true,
      liveSessionId: '00000000-0000-0000-0000-000000000001',
    });
    expect(result.outcome).toBe('unsupported');
    expect(result.answer?.chart).toBeUndefined();
    expect(result.answer?.spoken).toContain("A chart isn't available");
  });

  it('saves chart availability on its own text answer when the conversation moves on', async () => {
    const app = spokenApp(new SqliteThreadRepository(':memory:'), scope);
    const first = await app.type(question);
    expect(first.answer?.chart).toBeUndefined();
    expect(first.answer?.availableChart?.kind).toBe('line');
    expect(first.answer?.spoken).not.toContain(offer);
    await app.type('Show monthly sales for Hollis Partners', first.threadId);
    const saved = await app.threads.get(first.threadId, { tenantId: scope.tenantId, userId: scope.userId });
    const original = saved?.messages.find((m) => m.id === first.messageId);
    expect(original?.answer?.availableChart).toEqual(first.answer?.availableChart);
    expect(original?.answer?.availableChart?.title).toContain('Williams Collective');
  });
});
