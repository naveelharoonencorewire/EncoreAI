import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { describeFollowUp, memoryLines } from '@nudge/shared';
import type { ConversationState, FollowUp, Whisper } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { pipeline, router } from './support/pipeline';
import type { PipelineResult } from '../src/pipeline/pipeline-result';

// going deeper skips a view whose read holds nothing and takes the next one not yet given, so more is never a list of empty views

class NothingFrequentNoReturns extends MockDataProvider {
  override async getFrequentItems(): Promise<[]> {
    return [];
  }
  override async getReturns(): Promise<[]> {
    return [];
  }
}

class NothingLapsed extends MockDataProvider {
  override async getLapsedItems(): Promise<[]> {
    return [];
  }
  override async getReorderPointItems(): Promise<[]> {
    return [];
  }
}

class NothingLeftAtTheEnd extends NothingFrequentNoReturns {
  override async getWhispers(...a: Parameters<MockDataProvider['getWhispers']>): Promise<Whisper[]> {
    return (await super.getWhispers(...a)).map((w) => ({ ...w, opportunityGap: null }));
  }
}

class NothingLapsedOrLeftAtTheEnd extends NothingLeftAtTheEnd {
  override async getLapsedItems(): Promise<[]> {
    return [];
  }
  override async getReorderPointItems(): Promise<[]> {
    return [];
  }
}

const EMPTY_VIEW =
  /ordered often enough to flag|I don't have returns figures|gone without an order|I don't have any open opportunities|used to buy has gone/;

// an empty stopped-buying read is good news, so the answer that takes its place says so once, in that view's own sentence
const NOTHING_STOPPED = 'Nothing Williams Collective used to buy has gone without an order in the last six months.';

const times = (text: string | null | undefined): number => (text ?? '').split(NOTHING_STOPPED).length - 1;

async function walk(
  data: MockDataProvider,
  store = new ConversationStateStore(),
): Promise<{ turns: PipelineResult[]; state: ConversationState }> {
  const p = pipeline({ classifierLlm: new FakeLlmProvider(), data, state: store });
  const session = randomUUID();
  await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
  const turns: PipelineResult[] = [];
  for (let i = 0; i < 10 && turns.at(-1)?.outcome !== 'clarify'; i++) {
    turns.push(await p.run(session, scopeFromToken('dana'), 'give me more information', `m${i}`));
  }
  return { turns, state: store.getOrCreate(session, scopeFromToken('dana')) };
}

function voiced(data: MockDataProvider): (session: string, heard: string) => Promise<ToolCallOutcome> {
  const cache = new CacheService();
  const svc = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
  const args = (heard: string) => ({ customerName: 'Williams Collective', asked: heard, heard });
  return (session, heard) =>
    svc.executeToolCall(
      scopeFromToken('dana'),
      { callId: randomUUID(), sessionId: session, name: 'GetCustomerBriefing', arguments: args(heard) },
      randomUUID(),
    );
}

describe('going deeper past a view that holds nothing', () => {
  it('takes the next view not yet given when frequent items and returns come back empty', async () => {
    const { turns } = await walk(new NothingFrequentNoReturns());
    const written = turns.map((t) => t.answer?.written ?? '');
    for (const w of written) expect(w).not.toMatch(EMPTY_VIEW);
    expect(written.some((w) => w.includes('Total open opportunity'))).toBe(true);
    expect(turns.at(-1)?.clarificationQuestion).toMatch(/^I've been through everything their figures hold for Williams Collective\./);
  });

  it('keeps an empty view as read but never as given', async () => {
    const { state } = await walk(new NothingFrequentNoReturns());
    const served = Object.values(state.served ?? {}).flat();
    const empty = served.filter((s) => s.empty).map((s) => s.view.intent);
    expect(empty.sort()).toEqual(['frequent_items', 'returns_facts']);
    const covered = memoryLines(state).filter((l) => l.startsWith('Already covered'));
    expect(covered.length).toBeGreaterThan(0);
    for (const intent of ['frequent_items', 'returns_facts'] as const) {
      const topic = describeFollowUp({ intent });
      expect(topic).toBeTruthy();
      for (const l of covered) expect(l).not.toContain(topic);
    }
  });

  it('still answers two views when the one stacked second comes back empty', async () => {
    const p = pipeline({ classifierLlm: new FakeLlmProvider(), data: new NothingLapsed() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'give me more information', 'c2');
    expect(r.outcome).toBe('answered');
    const written = r.answer?.written ?? '';
    expect(written.replace(NOTHING_STOPPED, '')).not.toMatch(EMPTY_VIEW);
    expect(written).toContain('where their product mix has moved');
    expect(written).toContain('where they earn least');
    expect(written).toMatch(/I can also go into the product lines they buy nothing in or their top items\. Say yes/);
  });

  it('says there is nothing more once every view left holds nothing, and lists none of them', async () => {
    const { turns } = await walk(new NothingLeftAtTheEnd());
    for (const t of turns) expect(t.answer?.written ?? '').not.toMatch(EMPTY_VIEW);
    const last = turns.at(-1);
    expect(last?.outcome).toBe('clarify');
    expect(last?.clarificationQuestion).toBe(
      "I've been through everything their figures hold for Williams Collective. I can look up what's published about them, or go over any of it again.",
    );
    expect(turns.filter((t) => t.outcome !== 'clarify').length).toBe(4);
  });
});

describe('going deeper past a stopped-buying view that holds nothing', () => {
  it('says once, written and spoken, that nothing they used to buy has gone quiet, beside the two views answered', async () => {
    const p = pipeline({ classifierLlm: new FakeLlmProvider(), data: new NothingLapsed() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const r = await p.run(session, scopeFromToken('dana'), 'give me more information', 'c2');
    expect(r.outcome).toBe('answered');
    expect(times(r.answer?.written)).toBe(1);
    expect(times(r.answer?.spoken)).toBe(1);
    expect(r.answer?.written).toContain('where their product mix has moved');
    expect(r.answer?.written).toContain('where they earn least');
    expect(r.answer?.written).toContain(`${NOTHING_STOPPED}\n\nI can also go into`);
  });

  it('says it when the stopped-buying view is the first one read', async () => {
    const p = pipeline({ classifierLlm: new FakeLlmProvider(), data: new NothingLapsed() });
    const session = randomUUID();
    await p.run(session, scopeFromToken('dana'), "What are Williams Collective's top items?", 'c1');
    await p.run(session, scopeFromToken('dana'), 'which product groups are growing for Williams Collective', 'c2');
    const r = await p.run(session, scopeFromToken('dana'), 'give me more information', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('product groups they buy nothing in');
    expect(times(r.answer?.written)).toBe(1);
    expect(times(r.answer?.spoken)).toBe(1);
  });

  it('says it on one more only, however many follow', async () => {
    const { turns } = await walk(new NothingLapsed());
    expect(turns.filter((t) => times(t.answer?.written) > 0).length).toBe(1);
    expect(turns.filter((t) => times(t.answer?.spoken) > 0).length).toBe(1);
    expect(turns.filter((t) => times(t.clarificationQuestion) > 0).length).toBe(0);
  });

  it('says it out loud when more is asked for over voice, and hands voice no figure for it', async () => {
    const say = voiced(new NothingLapsed());
    const session = randomUUID();
    await say(session, 'What should I talk to Williams Collective about?');
    const r = await say(session, 'tell me more');
    expect(r.result.outcome).toBe('answered');
    expect(times(r.result.spoken)).toBe(1);
    expect(r.result.figures.join('\n')).not.toContain(NOTHING_STOPPED);
  });

  it('says nothing when the view that comes back empty is any other', async () => {
    const { turns } = await walk(new NothingFrequentNoReturns());
    for (const t of turns) {
      for (const s of [t.answer?.written, t.answer?.spoken, t.clarificationQuestion]) expect(s ?? '').not.toMatch(EMPTY_VIEW);
    }
  });

  it('goes ahead of the line that everything has been gone through when every view left holds nothing', async () => {
    const store = new ConversationStateStore();
    const p = pipeline({ classifierLlm: new FakeLlmProvider(), data: new NothingLapsedOrLeftAtTheEnd(), state: store });
    const session = randomUUID();
    const brief = await p.run(session, scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'c1');
    const custId = brief.resolvedCustId ?? 0;
    const state = store.getOrCreate(session, scopeFromToken('dana'));
    const given: FollowUp[] = [
      { intent: 'group_performance', groupView: 'drift' },
      { intent: 'group_performance', groupView: 'margin_low' },
      { intent: 'product_groups', groupFilter: 'gap' },
      { intent: 'item_facts', itemView: 'top' },
      { intent: 'pricing_risk' },
      { intent: 'recommendation' },
      { intent: 'trend_facts' },
    ];
    const before = state.served?.[custId] ?? [];
    state.served = { ...(state.served ?? {}), [custId]: [...before, ...given.map((view) => ({ view, turn: 1 }))] };
    store.save(state);
    const r = await p.run(session, scopeFromToken('dana'), 'give me more information', 'c2');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(
      `${NOTHING_STOPPED} I've been through everything their figures hold for Williams Collective. I can look up what's published about them, or go over any of it again.`,
    );
  });
});
