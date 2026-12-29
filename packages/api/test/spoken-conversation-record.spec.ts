import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, memoryLines, RECOMMEND_TOOL } from '@nudge/shared';
import type {
  Classification,
  ConversationState,
  MemoryNoteInput,
  PermissionScope,
  PortfolioView,
  RealtimeToolCallRequest,
  RecommendationDraft,
} from '@nudge/shared';
import type { RecommendInput } from '../src/llm/llm.provider';
import type { CustomerRecord, PortfolioRow } from '../src/data/data-provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// a spoken turn joins the record of the conversation as a typed one does, so what follows it out loud or typed knows it was asked

const scope = scopeFromToken('dana');
const WILLIAMS = 'Williams Collective';
const HOLLIS = 'Hollis Partners';

class Recording extends FakeLlmProvider {
  seen: (ConversationState | null)[] = [];
  contexts: (readonly string[] | undefined)[] = [];
  notes: MemoryNoteInput[] = [];
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    this.seen.push(req.state ? (JSON.parse(JSON.stringify(req.state)) as ConversationState) : null);
    return super.classify(req);
  }
  override async recommend(input: RecommendInput): Promise<RecommendationDraft> {
    this.contexts.push(input.context);
    return super.recommend(input);
  }
  async memoryNote(input: MemoryNoteInput): Promise<string> {
    this.notes.push(input);
    return 'They are working on Williams Collective.';
  }
}

const GOVERNMENT_IDS = Array.from({ length: 27 }, (_, i) => 1001 + i);
const longScope: PermissionScope = { ...scope, custIds: [...scope.custIds, ...GOVERNMENT_IDS] };

// a book long enough to page, whose rows say whether the ranking was cut to the government accounts or ran over all of them
class LongBook extends MockDataProvider {
  override async listCustomers(custIds: number[]): Promise<CustomerRecord[]> {
    const own = await super.listCustomers(custIds);
    const added = custIds
      .filter((id) => GOVERNMENT_IDS.includes(id))
      .map((custId) => ({ custId, name: `Agency ${custId}`, customerType: 'Government', accountNumber: null, aliases: [] }));
    return [...own, ...added];
  }
  override async getPortfolio(custIds: number[], _view: PortfolioView, limit: number, _group?: string, skip = 0): Promise<PortfolioRow[]> {
    const prefix = custIds.length === longScope.custIds.length ? 'ANY' : 'GOV';
    return custIds
      .map((_, i) => ({
        name: `${prefix} ${i + 1}`,
        rank: custIds.length - i,
        currentSales: (custIds.length - i) * 1000,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
      }))
      .slice(skip, skip + limit);
  }
}

function wired(data: MockDataProvider = new MockDataProvider(), as: PermissionScope = scope) {
  const llm = new Recording();
  const cache = new CacheService();
  const state = new ConversationStateStore();
  const typed = pipeline({ llm, data, cache, state });
  const svc = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    state,
    typed,
  );
  const conversation = randomUUID();
  const say = (name: string, args: RealtimeToolCallRequest['arguments']): Promise<ToolCallOutcome> =>
    svc.executeToolCall(
      as,
      { sessionId: 'voice', conversationId: conversation, callId: randomUUID(), name, arguments: args },
      randomUUID(),
    );
  const held = (): ConversationState => state.getOrCreate(conversation, as);
  return { llm, typed, conversation, say, held };
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('a spoken turn in the record of the conversation', () => {
  it('is noted in the words heard, with the account it was about', async () => {
    const w = wired();
    await w.say('GetCustomerBriefing', { customerName: WILLIAMS, heard: `brief me on ${WILLIAMS}` });
    const last = (w.held().turnNotes ?? []).at(-1);
    expect(last?.asked).toBe(`brief me on ${WILLIAMS}`);
    expect(last?.account).toBe(WILLIAMS);
  });

  it('is noted without the subject put beside the words for a published lookup', async () => {
    const w = wired();
    await w.say('LookUpPublished', { subject: 'Siemens Q120', needs: 'background', heard: 'what does that one do' });
    expect((w.held().turnNotes ?? []).at(-1)?.asked).toBe('what does that one do');
  });

  it('reaches the router on a typed turn that follows it', async () => {
    const w = wired();
    await w.say('GetCustomerBriefing', { customerName: WILLIAMS, heard: `brief me on ${WILLIAMS}` });
    await w.typed.run(w.conversation, scope, 'what are their best sellers', randomUUID());
    expect(memoryLines(w.llm.seen.at(-1) ?? null)).toContain(`Rep: brief me on ${WILLIAMS}`);
  });

  it('has the note of what the rep is working on written from it', async () => {
    const w = wired();
    await w.say('GetCustomerBriefing', { customerName: WILLIAMS, heard: `brief me on ${WILLIAMS}` });
    await settle();
    expect(w.llm.notes[0]?.turns[0]?.rep).toBe(`brief me on ${WILLIAMS}`);
    expect(w.held().memoryNote?.text).toBe('They are working on Williams Collective.');
  });
});

describe('"and X?" out loud', () => {
  it('asks the other account what the spoken turn before asked', async () => {
    const w = wired();
    const first = await w.say('GetRevenueSummary', { customerName: WILLIAMS, heard: `what were ${WILLIAMS} sales last year` });
    expect(first.served).toBe('GetRevenueSummary');
    const r = await w.say('GetCustomerBriefing', { customerName: HOLLIS, heard: `and what about ${HOLLIS}?` });
    expect(r.served).toBe('GetRevenueSummary');
    expect(r.customerName).toBe(HOLLIS);
  });

  it('takes "same for X" the same way', async () => {
    const w = wired();
    await w.say('GetRevenueSummary', { customerName: WILLIAMS, heard: `what were ${WILLIAMS} sales last year` });
    const r = await w.say('GetCustomerBriefing', { customerName: HOLLIS, heard: `same for ${HOLLIS}` });
    expect(r.served).toBe('GetRevenueSummary');
    expect(r.customerName).toBe(HOLLIS);
  });

  it('leaves a spoken question that names something new to the tool the model chose', async () => {
    const w = wired();
    await w.say('GetRevenueSummary', { customerName: WILLIAMS, heard: `what were ${WILLIAMS} sales last year` });
    const r = await w.say('GetCustomerBriefing', { customerName: HOLLIS, heard: `brief me on ${HOLLIS}` });
    expect(r.served).toBe('GetCustomerBriefing');
  });
});

describe('the recommendation out loud', () => {
  it('is written knowing the spoken turns before it', async () => {
    const w = wired();
    await w.say('GetCustomerBriefing', { customerName: WILLIAMS, heard: `brief me on ${WILLIAMS}` });
    await w.say(RECOMMEND_TOOL, { customerName: WILLIAMS, heard: 'what should I sell them next' });
    expect(w.llm.contexts.length).toBeGreaterThan(0);
    expect(w.llm.contexts.at(-1) ?? []).toContain(`Rep: brief me on ${WILLIAMS}`);
  });
});

describe('a ranking held across spoken turns', () => {
  const ranked = `who are my largest government customers`;

  it('is not read on by a bare "more" once a spoken answer about an account has come between', async () => {
    const w = wired(new LongBook(), longScope);
    const list = await w.say('GetPortfolio', { view: 'largest', heard: ranked });
    expect(list.result.written).toContain('GOV 1');
    await w.say('GetCustomerBriefing', { customerName: HOLLIS, heard: `brief me on ${HOLLIS}` });
    w.held().pendingMore = null;
    const more = await w.say(ASK_TOOL, { heard: 'more' });
    expect(more.served).not.toBe('GetPortfolio');
  });

  it('is still read on, filters and all, when the spoken model asks for its next rows after another answer', async () => {
    const w = wired(new LongBook(), longScope);
    await w.say('GetPortfolio', { view: 'largest', heard: ranked });
    await w.say('GetCustomerBriefing', { customerName: HOLLIS, heard: `brief me on ${HOLLIS}` });
    const next = await w.say('GetPortfolio', { view: 'largest', startAt: '6', heard: 'next five' });
    expect(next.result.written).toContain('GOV 6');
    expect(next.result.written).not.toContain('ANY 6');
  });

  it('is read on by the "more" straight after it', async () => {
    const w = wired(new LongBook(), longScope);
    await w.say('GetPortfolio', { view: 'largest', heard: ranked });
    w.held().pendingMore = null;
    const more = await w.say(ASK_TOOL, { heard: 'more' });
    expect(more.served).toBe('GetPortfolio');
    expect(more.result.written).toContain('GOV 6');
  });
});
