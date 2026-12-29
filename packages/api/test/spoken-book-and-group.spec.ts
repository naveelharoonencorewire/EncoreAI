import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  ASK_TOOL,
  BOOK_PICK_OPTION,
  BOOK_PICK_QUESTION,
  INDUSTRY_TOOL,
  PLAN_GOAL_LABELS,
  PLAN_GOAL_QUESTION,
  RECOMMEND_TOOL,
} from '@nudge/shared';
import type { RealtimeToolCallRequest, WhisperCategory } from '@nudge/shared';
import type { GroupOpportunityRow, NudgeDataProvider, PlanWhisperRow, PlanWhispers } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { LlmProvider } from '../src/llm/llm.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { byPlanOrder } from '../src/data/week-plan-rows';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a book or group answer typed gets is given out loud too, read from the words the rep said

const scope = scopeFromToken('dana');

type Args = RealtimeToolCallRequest['arguments'];

interface Voice {
  svc: RealtimeService;
  states: ConversationStateStore;
  session: string;
  call: (name: string, args: Args) => Promise<ToolCallOutcome>;
}

function voice(data: NudgeDataProvider = new MockDataProvider(), llm: LlmProvider = new FakeLlmProvider()): Voice {
  const cache = new CacheService();
  const states = new ConversationStateStore();
  const svc = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    states,
  );
  const session = randomUUID();
  const call = (name: string, args: Args) =>
    svc.executeToolCall(scope, { callId: randomUUID(), sessionId: session, name, arguments: args }, randomUUID());
  return { svc, states, session, call };
}

const said = (heard: string, more: Args = {}): Args => ({ asked: heard, heard, ...more });

const NAMES: Record<number, string> = { 1: 'Williams Collective', 165: 'Hollis Partners', 184: 'Singleton Company' };

// seven whispers of each kind asked, falling in gross profit
class WithPlan extends MockDataProvider {
  asked: WhisperCategory[][] = [];
  override async getPlanWhispers(custIds: number[], categories: WhisperCategory[]): Promise<PlanWhispers> {
    this.asked.push(categories);
    const rows: PlanWhisperRow[] = categories.flatMap((category) =>
      [7000, 6000, 5000, 4000, 3000, 2000, 1000].map((gp, i) => ({
        custId: custIds[i % custIds.length],
        name: NAMES[custIds[i % custIds.length]] ?? 'Not stated',
        category,
        channelId: 400 + i,
        channel: `${category} kind ${i + 1}`,
        product: null,
        said: `Whisper ${category} ${i + 1} says something worth a call.`,
        grossProfit: gp,
        revenue: gp * 4,
      })),
    );
    return { rows: rows.sort(byPlanOrder), total: rows.length };
  }
}

describe('a plan for the week asked out loud', () => {
  it('asks the goal first, whichever tool the spoken model reached for', async () => {
    for (const [name, args] of [
      [ASK_TOOL, said('give me a plan for the week')],
      ['GetPortfolio', said('give me a plan for the week', { view: 'opportunity' })],
    ] as const) {
      const v = voice(new WithPlan());
      const r = await v.call(name, args);
      expect(r.result.outcome, name).toBe('clarify');
      expect(r.result.spoken, name).toBe(PLAN_GOAL_QUESTION);
      expect(r.result.clarificationOptions, name).toEqual(PLAN_GOAL_LABELS);
    }
  });

  it('answers the goal said back with that kind of whisper across the book', async () => {
    const data = new WithPlan();
    const v = voice(data);
    await v.call(ASK_TOOL, said('plan my week'));
    const r = await v.call('GetWhispersByCategory', said("let's go with pricing", { category: 'Pricing' }));
    expect(r.result.outcome).toBe('answered');
    expect(r.intent).toBe('portfolio');
    expect(data.asked.at(-1)).toEqual(['Pricing']);
    expect(r.result.written).toContain('Whisper Pricing 1');
  });

  it('takes revenue and says so when asked what it would do at the goal question', async () => {
    const data = new WithPlan();
    const v = voice(data);
    await v.call(ASK_TOOL, said('give me a plan for the week'));
    const r = await v.call(ASK_TOOL, said('If you were me what would you do?'));
    expect(r.intent).toBe('portfolio');
    expect(data.asked.at(-1)).toEqual(['Revenue']);
    expect(r.result.spoken.startsWith("I'd increase revenue, so that's the goal this plan takes.")).toBe(true);
  });

  it('switches the plan showing to a goal said in a few words', async () => {
    const data = new WithPlan();
    const v = voice(data);
    await v.call(ASK_TOOL, said('give me a plan for the week to recover price'));
    const r = await v.call('GetWhispersByCategory', said('now look at new issues', { category: 'Monthly' }));
    expect(r.intent).toBe('portfolio');
    expect(data.asked.map((a) => a[0])).toEqual(['Pricing', 'Monthly']);
    expect(r.result.written).toContain('your plan for the week to look for new issues');
  });

  it("leaves the spoken model's pick when only its copy of the question came", async () => {
    const data = new WithPlan();
    const r = await voice(data).call(ASK_TOOL, { asked: 'give me a plan for the week' });
    expect(r.result.spoken).not.toBe(PLAN_GOAL_QUESTION);
    expect(data.asked).toHaveLength(0);
  });
});

const GROUPS_ASKED = said('what are the largest product groups for Williams Collective', { customerName: 'Williams Collective' });
const ITEMS_IN_THAT_GROUP = 'show me the top three items in that group for them';

describe('"that group" said straight after the product groups', () => {
  it('is the first group shown, put in the call and said back', async () => {
    const v = voice();
    await v.call('GetProductGroupPerformance', GROUPS_ASKED);
    const first = v.states.peek(v.session, scope)?.groupsShown?.[0] ?? '';
    expect(first.length).toBeGreaterThan(0);
    const r = await v.call('GetCustomerItems', said(ITEMS_IN_THAT_GROUP, { customerName: 'Williams Collective' }));
    expect(r.result.spoken.startsWith(`Taking ${first}, the first group shown.`)).toBe(true);
    expect(r.result.written).toContain(`top ${first} items`);
  });

  it("leaves the call as made when only the model's copy of the question came", async () => {
    const v = voice();
    await v.call('GetProductGroupPerformance', GROUPS_ASKED);
    const r = await v.call('GetCustomerItems', { asked: ITEMS_IN_THAT_GROUP, customerName: 'Williams Collective' });
    expect(r.result.spoken).not.toContain('the first group shown');
  });
});

describe('"if you were me" said with a list just given', () => {
  it('takes the top of the list and says why, whichever tool the model called', async () => {
    for (const name of [ASK_TOOL, RECOMMEND_TOOL]) {
      const v = voice();
      const list = await v.call('GetPortfolio', said('what are my largest accounts', { view: 'largest' }));
      const top = v.states.peek(v.session, scope)?.heldList?.shown.entries[0]?.name ?? '';
      expect(list.result.outcome, name).toBe('answered');
      expect(top.length, name).toBeGreaterThan(0);
      const r = await v.call(name, said('If you were me what would you do?'));
      expect(r.customerName, name).toBe(top);
      expect(r.result.spoken.startsWith(`I'd start with ${top}, first on that list`), name).toBe(true);
      expect(
        r.result.figures.some((f) => f.startsWith(`I'd start with ${top}`)),
        name,
      ).toBe(true);
    }
  });
});

// lighting accounts with wallet share whispers, beside one wire and one gear account
function opportunityRows(custIds: number[]): GroupOpportunityRow[] {
  const at = (i: number) => custIds[i % custIds.length];
  const lighting = [9000, 8000, 7000, 6000, 5000].map((gp, i) => ({
    custId: at(i),
    name: `Lit Account ${i + 1}`,
    category: 'Lighting',
    grossProfit: gp,
    realistic: gp * 2,
    bought: 1000,
    couldBuy: 50000,
  }));
  return [
    ...lighting,
    { custId: at(5), name: 'Wire Account', category: 'WIRE', grossProfit: 99000, realistic: null, bought: null, couldBuy: null },
    { custId: at(6), name: 'Gear Account', category: 'GEAR', grossProfit: 88000, realistic: null, bought: null, couldBuy: null },
  ];
}

class WithOpportunities extends MockDataProvider {
  override async listOpportunityGroups(): Promise<string[]> {
    return ['Lighting', 'WIRE', 'GEAR'];
  }
  override async getGroupOpportunities(custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]> {
    return opportunityRows(custIds).filter((r) => categories.includes(r.category));
  }
}

const TOP_LIGHTING = said('What are my top lighting opportunities?', { view: 'opportunity' });

describe("a product group's opportunities across the book, asked out loud", () => {
  it('ranks the wallet share whispers of the group said', async () => {
    const r = await voice(new WithOpportunities()).call('GetPortfolio', TOP_LIGHTING);
    expect(r.intent).toBe('portfolio');
    expect(r.result.written).toContain('Lit Account 1');
    expect(r.result.written).not.toContain('Wire Account');
  });

  it('answers which customers to sell a group to with an account in play', async () => {
    const v = voice(new WithOpportunities());
    await v.call('GetCustomerBriefing', said('brief me on Williams Collective', { customerName: 'Williams Collective' }));
    const r = await v.call(
      'GetPortfolio',
      said('Which customers should I sell lighting to?', { view: 'group_leaders', productName: 'lighting' }),
    );
    expect(r.result.written).toContain('Lit Account 1');
    expect(r.result.written).not.toContain('Wire Account');
  });

  it('says a group the book holds no whispers for has none, then gives the largest of every kind', async () => {
    const r = await voice(new WithOpportunities()).call(
      'GetPortfolio',
      said('What whispers do I have for Telecommunications?', { view: 'opportunity' }),
    );
    expect(r.result.written).toMatch(
      /^There are no Telecommunications whispers across your accounts, since that isn't one of the product groups in your data\./,
    );
  });

  it('asks the trade for the makers of the group just ranked', async () => {
    const v = voice(new WithOpportunities());
    await v.call('GetPortfolio', TOP_LIGHTING);
    const r = await v.call(INDUSTRY_TOOL, said('Which manufacturers should I lead with?'));
    expect(r.spans.some((sp) => (sp.detail ?? '').includes('Which makers are known in the trade for Lighting'))).toBe(true);
    expect(r.result.written).not.toContain('Lit Account');
  });

  it("leaves the model's view when only its copy of the question came", async () => {
    const r = await voice(new WithOpportunities()).call('GetPortfolio', {
      asked: 'What are my top lighting opportunities?',
      view: 'opportunity',
    });
    expect(r.result.written).not.toContain('Lit Account');
  });
});

describe('the parts beside a spoken answer', () => {
  const ON_SCREEN = 'The rest of what you asked is on your screen.';

  it('puts where the product mix moved on screen beside the trend for what changed', async () => {
    const r = await voice().call(
      'GetCustomerTrend',
      said('what changed for Williams Collective?', { customerName: 'Williams Collective' }),
    );
    expect(r.result.onScreen).toContain('where their product mix has moved');
    expect(r.result.spoken).toContain(ON_SCREEN);
    expect(r.result.spoken).not.toContain('Fell most');
  });

  it("puts an item's orders and units by period on screen under its history", async () => {
    const r = await voice().call(
      'GetInvoiceOrSkuHistory',
      said('how many orders and units of 4325394 did Williams Collective buy in the last month/quarter/year', {
        customerName: 'Williams Collective',
        itemCode: '4325394',
      }),
    );
    expect(r.result.onScreen).toContain('item 4325394 by period');
    expect(r.result.spoken).toContain(ON_SCREEN);
  });

  it("puts a group's most popular items on screen beside its largest buyers", async () => {
    const r = await voice().call(
      'GetPortfolio',
      said('Who are my largest customers in Lighting? What are the most popular items?', {
        view: 'group_leaders',
        productName: 'Lighting',
      }),
    );
    expect(r.result.written).toContain('your largest accounts in Lighting');
    expect(r.result.onScreen).toContain('the most popular items in Lighting');
    expect(r.result.spoken).toContain(ON_SCREEN);
  });

  it('puts the units of each best seller by period on screen beside the ranking', async () => {
    const r = await voice().call('GetPortfolio', said('what are my best sellers over the last month/quarter/year', { view: 'top_items' }));
    expect(r.result.onScreen).toContain('units of each item by period');
    expect(r.result.spoken).toContain(ON_SCREEN);
    expect(r.spans.some((sp) => sp.stage === 'validate' && sp.status === 'fallback')).toBe(false);
  });
});

describe('questions asked back out loud', () => {
  const WHICH = 'Which whispers for Williams Collective: the briefing, or one kind?';
  const WHISPERS_ON = 'give me data whispers on Williams Collective';

  it('asks which whispers for whispers on an account with no kind named, and answers the kind said next', async () => {
    const v = voice();
    const r = await v.call('GetCustomerBriefing', said(WHISPERS_ON, { customerName: 'Williams Collective' }));
    expect(r.result.outcome).toBe('clarify');
    expect(r.result.spoken).toBe(WHICH);
    expect(r.result.clarificationOptions?.[0]).toBe('Brief me on Williams Collective');
    const next = await v.call('GetWhispersByCategory', said('the pricing ones', { category: 'Pricing' }));
    expect(next.result.outcome).toBe('answered');
    expect(next.customerName).toBe('Williams Collective');
  });

  it('gives the briefing the model asked for when only its copy of the question came', async () => {
    const r = await voice().call('GetCustomerBriefing', { asked: WHISPERS_ON, customerName: 'Williams Collective' });
    expect(r.result.spoken).not.toBe(WHICH);
  });

  it('offers a pick across the book beside which customer for a priority, and answers it with the accounts to call first', async () => {
    const v = voice();
    const r = await v.call('GetCustomerBriefing', said('What is the most important thing I do this week?'));
    expect(r.result.outcome).toBe('clarify');
    expect(r.result.spoken).toBe(BOOK_PICK_QUESTION);
    expect(r.result.clarificationOptions).toEqual([BOOK_PICK_OPTION]);
    const pick = await v.call(ASK_TOOL, said('pick across my book'));
    expect(pick.served).toBe('GetPortfolio');
    expect(pick.result.written).toContain('## the accounts to call first');
  });
});
