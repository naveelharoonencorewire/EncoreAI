import { describe, it, expect, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { memoryLines, noteDue, withoutFigureSentences, withTurnNote } from '@nudge/shared';
import type { Classification, ConversationState, MemoryNoteInput } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';
import { recordLlmCall } from '../src/common/llm-call-log';

// the router and the answer writer are told what came before as words written by code, plus a note of what the rep is after with every figure taken out

class Remembering extends FakeLlmProvider {
  seen: (ConversationState | null)[] = [];
  notes: MemoryNoteInput[] = [];
  release: (() => void) | null = null;
  constructor(private readonly note: string) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    this.seen.push(req.state ? (JSON.parse(JSON.stringify(req.state)) as ConversationState) : null);
    return super.classify(req);
  }
  async memoryNote(input: MemoryNoteInput): Promise<string> {
    this.notes.push(input);
    await new Promise<void>((r) => (this.release = r));
    recordLlmCall({
      stage: 'answer_gen',
      provider: 'openai',
      model: 'gpt-5.4-mini',
      temperature: 0,
      system: '',
      user: '',
      completion: '',
      promptTokens: 100,
      completionTokens: 20,
      totalTokens: 120,
      startedAt: Date.now(),
      durationMs: 1,
    });
    return this.note;
  }
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

const OTHER = 'Hollis Partners';

describe('the record of the conversation', () => {
  it('reaches the router on the next turn as the question asked and the kind of answer it got', async () => {
    const llm = new Remembering('They are preparing a call on Williams Collective.');
    const p = pipeline({ llm });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'what has Williams Collective stopped buying', 'c1');
    llm.release?.();
    await settle();
    await p.run(session, scopeFromToken('dana'), 'what are their best sellers', 'c2');
    const lines = memoryLines(llm.seen[llm.seen.length - 1]);
    expect(lines).toContain('Rep: what has Williams Collective stopped buying');
    expect(lines).toContain('Nudge: what they have stopped buying for Williams Collective');
    expect(lines).toContain('Already covered for Williams Collective: what they have stopped buying.');
  });

  it('writes the note after the answer has gone, and a slow note holds nothing up', async () => {
    const llm = new Remembering('They are working on Williams Collective.');
    const p = pipeline({ llm });
    const session = randomUUID();
    const r = await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    expect(r.outcome).toBe('answered');
    expect(llm.notes).toHaveLength(1);
    expect(llm.notes[0].turns[0].rep).toBe('What should I talk to Williams Collective about?');
    expect(llm.notes[0].turns[0].nudge.length).toBeGreaterThan(0);
    expect(r.backgroundLlmCalls).toBeDefined();
    const second = await p.run(session, scopeFromToken('dana'), 'what are their best sellers', 'c2');
    expect(second.outcome).toBe('answered');
    expect(llm.seen[llm.seen.length - 1]?.memoryNote ?? null).toBeNull();
    llm.release?.();
    expect(await r.backgroundLlmCalls).toEqual([expect.objectContaining({ model: 'gpt-5.4-mini', totalTokens: 120 })]);
    await settle();
    await p.run(session, scopeFromToken('dana'), 'what has dropped off', 'c3');
    expect(llm.seen[llm.seen.length - 1]?.memoryNote?.text).toBe('They are working on Williams Collective.');
  });

  it('keeps no sentence of the note that holds a figure', async () => {
    const llm = new Remembering('They are working on Williams Collective. Sales were $1.2m last year. Wire is their growth line.');
    const p = pipeline({ llm });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    llm.release?.();
    await settle();
    await p.run(session, scopeFromToken('dana'), 'what are their best sellers', 'c2');
    expect(llm.seen[llm.seen.length - 1]?.memoryNote?.text).toBe('They are working on Williams Collective. Wire is their growth line.');
  });
});

describe('taking figures out', () => {
  it('drops each sentence with a digit, a currency sign, a percentage or a number word', () => {
    const text = [
      'They are preparing a call.',
      'Margin is 22%.',
      'They spent $40k.',
      'Orders fell by three hundred.',
      'Sales doubled.',
      'Wire is their growth line.',
    ].join(' ');
    expect(withoutFigureSentences(text)).toBe('They are preparing a call. Wire is their growth line.');
  });

  it('keeps a digit that is part of an account name', () => {
    expect(withoutFigureSentences('They are on 3M Canada next. It sold 3 items.', ['3M Canada'])).toBe('They are on 3M Canada next.');
  });

  it('gives the writer no line with a figure in it, while the router keeps the rep words whole', () => {
    const state = new ConversationStateStore().getOrCreate('w', scopeFromToken('dana'));
    state.turnNo = 1;
    withTurnNote(state, {
      turn: 1,
      asked: 'which customers bought over $50k',
      got: 'a view across all their accounts',
      custId: null,
      account: null,
      said: '',
    });
    expect(memoryLines(state)).toContain('Rep: which customers bought over $50k');
    expect(memoryLines(state, true)).not.toContain('Rep: which customers bought over $50k');
    expect(memoryLines(state, true)).toContain('Nudge: a view across all their accounts');
  });
});

describe('when the note is due', () => {
  const at = (turns: { turn: number; custId: number | null }[], note: ConversationState['memoryNote'] = null): ConversationState => {
    const state = new ConversationStateStore().getOrCreate(randomUUID(), scopeFromToken('dana'));
    for (const t of turns) withTurnNote(state, { ...t, asked: 'q', got: 'a', account: t.custId ? 'X' : null, said: '' });
    state.memoryNote = note;
    return state;
  };

  it('is due on the first account and when the rep moves to another', () => {
    expect(noteDue(at([{ turn: 1, custId: 7 }]))).toBe(true);
    expect(noteDue(at([{ turn: 1, custId: null }]))).toBe(false);
    expect(noteDue(at([{ turn: 2, custId: 7 }], { text: 'n', turn: 1, custId: 7 }))).toBe(false);
    expect(noteDue(at([{ turn: 2, custId: 8 }], { text: 'n', turn: 1, custId: 7 }))).toBe(true);
  });

  it('is due every three turns on the same account', () => {
    const turns = [2, 3, 4].map((turn) => ({ turn, custId: 7 }));
    expect(noteDue(at(turns.slice(0, 2), { text: 'n', turn: 1, custId: 7 }))).toBe(false);
    expect(noteDue(at(turns, { text: 'n', turn: 1, custId: 7 }))).toBe(true);
  });
});

describe('the router prompt', () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });

  async function sentFor(state: ConversationState): Promise<string> {
    const sent: { messages: { content: string }[] }[] = [];
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as { messages: { content: string }[] });
      return { ok: true, json: async () => ({ choices: [{ message: { content: '{"intent":"item_facts"}' } }] }) } as unknown as Response;
    }) as unknown as typeof fetch;
    await new OpenAiLlmProvider({ apiKey: 'k', fastModel: 'm', smartModel: 'm' }).classify({ text: 'and Hollis?', state });
    const m = sent[0]?.messages ?? [];
    return m[m.length - 1]?.content ?? '';
  }

  it('is unchanged when nothing came before', async () => {
    const state = new ConversationStateStore().getOrCreate('r1', scopeFromToken('dana'));
    expect(await sentFor(state)).toBe('\nUser: and Hollis?');
  });

  it('carries the earlier turns ahead of the question and never the note, which only the writer reads', async () => {
    const state = new ConversationStateStore().getOrCreate('r2', scopeFromToken('dana'));
    withTurnNote(state, {
      turn: 1,
      asked: 'what has Acme stopped buying',
      got: 'what they have stopped buying for Acme',
      custId: 1,
      account: 'Acme',
      said: '',
    });
    state.memoryNote = { text: 'They are chasing lapsed lines.', turn: 1, custId: 1 };
    const user = await sentFor(state);
    expect(user).toContain('Rep: what has Acme stopped buying');
    expect(user).toContain('Nudge: what they have stopped buying for Acme');
    expect(user).not.toContain('chasing lapsed lines');
    expect(user.endsWith('User: and Hollis?')).toBe(true);
    expect(memoryLines(state, true)).toContain(
      'Background, written a few turns ago, on what the rep is working on: They are chasing lapsed lines.',
    );
  });
});

describe('a follow-up naming another account', () => {
  it('repeats a briefing for that account rather than asking what the rep wants to know', async () => {
    const p = pipeline();
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), `same for ${OTHER}`, 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerBriefing');
    expect(r.resolvedCustomerName).toBe(OTHER);
  });

  it('still asks what they want when a name is all there is', async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), OTHER, 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(`What would you like to know about ${OTHER}?`);
  });
});
