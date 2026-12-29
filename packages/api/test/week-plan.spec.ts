import { describe, it, expect } from 'vitest';
import {
  asksForAPlan,
  isGoalLabel,
  NO_CALENDAR_GOAL_QUESTION,
  planGoalIn,
  planGoalReply,
  PLAN_GOAL_LABELS,
  PLAN_GOAL_QUESTION,
  switchesPlanGoal,
  WEEK_PLAN_MORE,
  WEEK_PLAN_NOTE,
} from '@nudge/shared';
import type { Classification, WhisperCategory, WorkReading } from '@nudge/shared';
import type { PlanWhisperRow, PlanWhispers } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { byPlanOrder, mergePlan } from '../src/data/week-plan-rows';
import { pipeline } from './support/pipeline';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { CacheService } from '../src/cache/cache.service';

const NAMES: Record<number, string> = { 1: 'Williams Collective', 165: 'Hollis Partners', 184: 'Singleton Company' };

// seven whispers of each kind asked, falling in gross profit, so a page of five leaves two for more
class WithPlan extends MockDataProvider {
  asked: { categories: WhisperCategory[]; fromRanking: boolean }[] = [];
  override async getPlanWhispers(custIds: number[], categories: WhisperCategory[], fromRanking: boolean): Promise<PlanWhispers> {
    this.asked.push({ categories, fromRanking });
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

// the live model reads a plan for the week as needing an account, which is what the words have to overturn
class AsksWhichCustomer extends FakeLlmProvider {
  calls = 0;
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    this.calls += 1;
    const c = await super.classify(req);
    if (/\bweek\b/i.test(req.text))
      return {
        ...c,
        intent: 'clarification_required',
        requiresClarification: true,
        clarificationQuestion: 'Which customer would you like a weekly plan for?',
      };
    return c;
  }
}

// and reads a book question with no book words in it as a question about work in general
class ReadsAsWork extends FakeLlmProvider {
  async workReading(): Promise<WorkReading> {
    return 'work';
  }
}

function planPipeline(): { p: PipelineService; data: WithPlan; llm: AsksWhichCustomer } {
  const data = new WithPlan();
  const llm = new AsksWhichCustomer();
  const p = pipeline({ data, classifierLlm: llm, answerLlm: new ReadsAsWork() });
  return { p, data, llm };
}

describe('the words of a plan for the week', () => {
  it('asks for a plan for a stretch of time and not for a call', () => {
    expect(asksForAPlan('Give me a plan for the week')).toBe(true);
    expect(asksForAPlan('what should I focus on this week?')).toBe(true);
    expect(asksForAPlan('what are my priorities today')).toBe(true);
    expect(asksForAPlan('give me a call plan for Williams Collective')).toBe(false);
    expect(asksForAPlan('plan for my visit this week')).toBe(false);
    expect(asksForAPlan('how did sales do last week')).toBe(false);
    expect(asksForAPlan('which accounts should I prioritize this week')).toBe(false);
    expect(asksForAPlan("OK, what's the one thing I should do today?")).toBe(true);
    expect(asksForAPlan('what should I do today')).toBe(true);
    expect(asksForAPlan('the main thing to focus on this week')).toBe(true);
    expect(asksForAPlan('what should I do next after the call')).toBe(false);
    expect(asksForAPlan('what is the one thing they buy most')).toBe(false);
  });

  it('reads a goal from its label, its number, a few words or a skip, and a longer reply as a new question', () => {
    expect(planGoalIn('Give me a plan for the week')).toBeNull();
    expect(planGoalIn('a plan for the week to recover price')).toBe('Pricing');
    expect(planGoalReply('Increase revenue')).toBe('Revenue');
    expect(planGoalReply('Improve operational costs')).toBe('Operations');
    expect(planGoalReply('Recover price')).toBe('Pricing');
    expect(planGoalReply('Reverse trends')).toBe('Trending');
    expect(planGoalReply('Look for new issues')).toBe('Monthly');
    expect(planGoalReply('Everything')).toBe('everything');
    expect(planGoalReply('3')).toBe('Pricing');
    expect(planGoalReply('you pick')).toBe('Revenue');
    expect(planGoalReply('across my whole book')).toBe('Revenue');
    expect(planGoalReply('brief me on Williams Collective')).toBeNull();
    expect(planGoalReply('what did Williams Collective buy in lighting over the last two years and why did sales drop')).toBeNull();
    expect(isGoalLabel('recover price')).toBe(true);
    expect(isGoalLabel('recover price for Williams')).toBe(false);
  });

  it('reads a goal word typed a letter or two out at the goal question', () => {
    expect(planGoalReply('eveything')).toBe('everything');
    expect(planGoalReply('revenu')).toBe('Revenue');
    expect(planGoalReply('reverse trnds')).toBe('Trending');
    expect(planGoalReply('new isues')).toBe('Monthly');
    expect(planGoalReply('prince')).toBeNull();
  });

  it('reads a goal named once a plan is showing, and leaves a longer question or a goal-free one alone', () => {
    expect(switchesPlanGoal('now look at new issues')).toBe('Monthly');
    expect(switchesPlanGoal('what about recover price')).toBe('Pricing');
    expect(switchesPlanGoal('show me reverse trends instead')).toBe('Trending');
    expect(switchesPlanGoal('Increase revenue')).toBe('Revenue');
    expect(switchesPlanGoal('Everything')).toBe('everything');
    expect(switchesPlanGoal('margins')).toBe('Pricing');
    expect(switchesPlanGoal('3')).toBeNull();
    expect(switchesPlanGoal('which of these accounts had the biggest fall in revenue last quarter overall')).toBeNull();
    expect(switchesPlanGoal('tell me more about the second one')).toBeNull();
  });

  it('ranks by gross profit alone, whatever weighting the company gives the channel', () => {
    const row = (name: string, gp: number): PlanWhisperRow => ({
      custId: 1,
      name,
      category: 'Pricing',
      channelId: 405,
      channel: null,
      product: null,
      said: null,
      grossProfit: gp,
      revenue: null,
    });
    const merged = mergePlan([{ rows: [row('Low', 10), row('Big', 9000), row('Middle', 500)], total: 3 }], 50);
    expect(merged.rows.map((r) => r.name)).toEqual(['Big', 'Middle', 'Low']);
  });
});

describe('a plan for the week', () => {
  it('asks the goal first, with the goals as options and no classifier call', async () => {
    const { p, llm } = planPipeline();
    const r = await p.run('ask', scopeFromToken('dana'), 'Give me a plan for the week', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(PLAN_GOAL_QUESTION);
    expect(r.clarificationOptions).toEqual(PLAN_GOAL_LABELS);
    expect(llm.calls).toBe(0);
  });

  it('answers the goal picked with that kind of whisper by gross profit', async () => {
    const { p, data, llm } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('pick', s, 'Give me a plan for the week', 'c1');
    const r = await p.run('pick', s, 'Recover price', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('portfolio');
    expect(llm.calls).toBe(0);
    expect(data.asked.at(-1)).toEqual({ categories: ['Pricing'], fromRanking: false });
    const written = r.answer?.written ?? '';
    expect(written).toContain('recover price');
    expect(written).toContain('Whisper Pricing 1');
    expect(written).not.toContain('Whisper Pricing 6');
    expect(written.indexOf('Whisper Pricing 1')).toBeLessThan(written.indexOf('Whisper Pricing 2'));
    expect(written).toContain(WEEK_PLAN_NOTE);
    expect(written).toContain(WEEK_PLAN_MORE);
    expect(written).not.toMatch(/Showing \d/);
  });

  it('reads the revenue whispers when the rep skips the goal', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('skip', s, 'Give me a plan for the week', 'c1');
    const r = await p.run('skip', s, 'Across my whole book', 'c2');
    expect(r.outcome).toBe('answered');
    expect(data.asked.at(-1)).toEqual({ categories: ['Revenue'], fromRanking: false });
  });

  it('reads their own ranking across every kind for everything', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('all', s, 'Give me a plan for the week', 'c1');
    await p.run('all', s, 'Everything', 'c2');
    expect(data.asked.at(-1)?.fromRanking).toBe(true);
    expect(data.asked.at(-1)?.categories.sort()).toEqual(['Monthly', 'Operations', 'Pricing', 'Revenue', 'Trending']);
  });

  it('answers at once when the goal is already in the words', async () => {
    const { p, data, llm } = planPipeline();
    const r = await p.run('said', scopeFromToken('dana'), 'Give me a plan for the week to reverse trends', 'c1');
    expect(r.outcome).toBe('answered');
    expect(llm.calls).toBe(0);
    expect(data.asked.at(-1)?.categories).toEqual(['Trending']);
  });

  it('reads anything but a goal after the question as a new question', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('new', s, 'Give me a plan for the week', 'c1');
    const r = await p.run('new', s, 'Brief me on Williams Collective', 'c2');
    expect(data.asked).toHaveLength(0);
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    const after = await p.run('new', s, 'Recover price', 'c3');
    expect(data.asked).toHaveLength(0);
    expect(after.clarificationQuestion).not.toBe(PLAN_GOAL_QUESTION);
  });

  it('reads a short reply naming an account as a question about it, though it holds a goal word', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('short', s, 'Give me a plan for the week', 'c1');
    const r = await p.run('short', s, 'Williams Collective sales', 'c2');
    expect(data.asked).toHaveLength(0);
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('keeps the plan when the words also read as open quotes or how the book is moving', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    const quotes = await p.run('mixed', s, 'Give me a plan for the week to increase revenue from my open quotes', 'c1');
    expect(quotes.answer?.written).toContain('Whisper Revenue 1');
    const trend = await p.run('mixed', s, 'What should I focus on this week to reverse trends? How is my business trending?', 'c2');
    expect(trend.answer?.written).toContain('Whisper Trending 1');
    expect(data.asked.map((a) => a.categories[0])).toEqual(['Revenue', 'Trending']);
  });

  it('switches the plan to a goal named once one is showing, typed, as a button or in a few words', async () => {
    const { p, data, llm } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('switch', s, 'give me a plan for the week', 'c1');
    await p.run('switch', s, 'Increase revenue', 'c2');
    const switches: Array<[string, string]> = [
      ['now look at new issues', 'look for new issues'],
      ['what about recover price', 'recover price'],
      ['show me reverse trends instead', 'reverse trends'],
      ['Increase revenue', 'increase revenue'],
    ];
    for (const [i, [said, aim]] of switches.entries()) {
      const r = await p.run('switch', s, said, `c${i + 3}`);
      expect(r.outcome).toBe('answered');
      expect(r.intent).toBe('portfolio');
      expect(r.answer?.written).toContain(`your plan for the week to ${aim}`);
    }
    await p.run('switch', s, 'more', 'c7');
    const button = await p.run('switch', s, 'Recover price', 'c8');
    expect(button.answer?.written).toContain('your plan for the week to recover price');
    // a goal read once is served from the cache after, so each kind is read from the data once
    expect(data.asked.map((a) => a.categories[0])).toEqual(['Revenue', 'Monthly', 'Pricing', 'Trending']);
    expect(llm.calls).toBe(0);
  });

  it('answers a goal misspelled at the goal question', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('typo', s, 'give me a plan for the week', 'c1');
    const r = await p.run('typo', s, 'eveything', 'c2');
    expect(r.outcome).toBe('answered');
    expect(data.asked.at(-1)?.fromRanking).toBe(true);
  });

  it('leaves a goal word to the account once another answer has followed the plan', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('after', s, 'Give me a plan for the week to reverse trends', 'c1');
    await p.run('after', s, 'Brief me on Williams Collective', 'c2');
    await p.run('after', s, 'what about recover price', 'c3');
    expect(data.asked.map((a) => a.categories[0])).toEqual(['Trending']);
  });

  it('reads on to the next whispers for more', async () => {
    const { p } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('more', s, 'Give me a plan for the week to recover price', 'c1');
    const more = await p.run('more', s, 'more', 'c2');
    expect(more.answer?.written).toContain('Whisper Pricing 6');
    expect(more.answer?.written).toContain('Whisper Pricing 7');
    expect(more.answer?.written).not.toContain('Whisper Pricing 1 ');
    expect(more.answer?.written).not.toContain(WEEK_PLAN_MORE);
  });

  it('pages on past the fiftieth whisper the first read held', async () => {
    class SixtyFive extends MockDataProvider {
      override async getPlanWhispers(
        custIds: number[],
        categories: WhisperCategory[],
        _fromRanking: boolean,
        limit: number,
      ): Promise<PlanWhispers> {
        const rows: PlanWhisperRow[] = Array.from({ length: 65 }, (_, i) => ({
          custId: custIds[0],
          name: 'Williams Collective',
          category: categories[0],
          channelId: 401,
          channel: 'Pricing',
          product: null,
          said: `Whisper ${i + 1}.`,
          grossProfit: 10_000 - i,
          revenue: null,
        }));
        return { rows: rows.slice(0, limit), total: rows.length };
      }
    }
    const tools = new SalesToolRouter(new SixtyFive(), new CacheService());
    const page = (startAt: number) =>
      tools.runPortfolio({ scope: scopeFromToken('dana'), view: 'week_plan', groupQuery: 'Pricing', startAt });
    expect((await page(46)).nextStartAt).toBe(51);
    const past = await page(51);
    expect(past.entries).toHaveLength(5);
    expect(past.nextStartAt).toBe(56);
    expect((await page(61)).nextStartAt).toBeNull();
  });

  it('takes the top of the plan for what it would do in the rep place, with the row kind and figure as the reason', async () => {
    const { p } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('ifme', s, 'Give me a plan for the week to recover price', 'c1');
    const r = await p.run('ifme', s, 'If you were me what would you do?', 'c2');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    expect(r.answer?.written).toMatch(
      /^I'd start with Williams Collective, first on that list: Pricing kind 1, \$7,000 in gross profit\. Whisper Pricing 1/,
    );
  });

  it('briefs the account on the row picked from the plan', async () => {
    const { p } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('row', s, 'Give me a plan for the week to recover price', 'c1');
    const r = await p.run('row', s, 'tell me about the second one', 'c2');
    expect(r.resolvedCustomerName).toBe('Hollis Partners');
  });

  it("leaves a plan naming an account or pointing at the one in play to that account's question", async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    const named = await p.run('acct', s, 'Give me a plan for the week for Williams Collective', 'c1');
    expect(named.clarificationQuestion).not.toBe(PLAN_GOAL_QUESTION);
    const theirs = await p.run('acct', s, 'what should their plan be this week', 'c2');
    expect(theirs.clarificationQuestion).not.toBe(PLAN_GOAL_QUESTION);
    expect(data.asked).toHaveLength(0);
  });

  it('answers growing my business as the plan to increase revenue across the book, an account in play or not', async () => {
    expect(asksForAPlan('how can I grow their business this week')).toBe(false);
    for (const said of [
      'How can I grow my business this week?',
      'how can I grow my buiness this week',
      'tell me how to grow my buiness this week across all my customers',
    ]) {
      const { p, data, llm } = planPipeline();
      const s = scopeFromToken('dana');
      await p.run('grow', s, 'Brief me on Williams Collective', 'c1');
      const calls = llm.calls;
      const r = await p.run('grow', s, said, 'c2');
      expect(r.outcome).toBe('answered');
      expect(r.intent).toBe('portfolio');
      expect(r.answer?.written).toContain('your plan for the week to increase revenue');
      expect(data.asked.at(-1)?.categories).toEqual(['Revenue']);
      expect(llm.calls).toBe(calls);
    }
  });

  it('offers the plan for what the rep has planned this week, since there is no calendar to read', async () => {
    const { p, data, llm } = planPipeline();
    const s = scopeFromToken('dana');
    const r = await p.run('cal', s, 'What do i have planned for this week?', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(NO_CALENDAR_GOAL_QUESTION);
    expect(r.clarificationOptions).toEqual(PLAN_GOAL_LABELS);
    expect(llm.calls).toBe(0);
    const picked = await p.run('cal', s, 'Recover price', 'c2');
    expect(picked.answer?.written).toContain('your plan for the week to recover price');
    expect(data.asked.at(-1)?.categories).toEqual(['Pricing']);
  });

  it('answers a goal button tapped after other answers, with no account in play', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('late', s, 'What should I focus on this week?', 'c1');
    await p.run('late', s, 'Which accounts have stopped buying?', 'c2');
    await p.run('late', s, 'Hello', 'c3');
    const r = await p.run('late', s, 'Look for new issues', 'c4');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.written).toContain('your plan for the week to look for new issues');
    expect(data.asked.at(-1)?.categories).toEqual(['Monthly']);
  });

  it('answers a goal button tapped straight after the top of a list was picked for the rep', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('picked', s, 'Give me a plan for the week to recover price', 'c1');
    const ifMe = await p.run('picked', s, 'If you were me what would you do?', 'c2');
    expect(ifMe.resolvedCustomerName).toBe('Williams Collective');
    const r = await p.run('picked', s, 'Look for new issues', 'c3');
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.written).toContain('your plan for the week to look for new issues');
    expect(data.asked.at(-1)?.categories).toEqual(['Monthly']);
  });

  it('leaves a goal button to the picked account once the rep has asked about it', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('picked2', s, 'Give me a plan for the week to recover price', 'c1');
    await p.run('picked2', s, 'If you were me what would you do?', 'c2');
    const before = data.asked.length;
    await p.run('picked2', s, 'Brief me on Williams Collective', 'c3');
    await p.run('picked2', s, 'Look for new issues', 'c4');
    expect(data.asked).toHaveLength(before);
  });

  it('leaves a goal button tapped late to the account in play, and a goal in other words to the classifier', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('late2', s, 'What should I focus on this week?', 'c1');
    await p.run('late2', s, 'Which accounts have stopped buying?', 'c2');
    await p.run('late2', s, 'look for issues across the industry', 'c3');
    expect(data.asked).toHaveLength(0);
    await p.run('late2', s, 'Brief me on Williams Collective', 'c4');
    await p.run('late2', s, 'Look for new issues', 'c5');
    expect(data.asked).toHaveLength(0);
  });

  it('asks the goal with an account in play when the words do not point at it', async () => {
    const { p } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('inplay', s, 'Brief me on Williams Collective', 'c1');
    const r = await p.run('inplay', s, 'Give me a plan for the week', 'c2');
    expect(r.clarificationQuestion).toBe(PLAN_GOAL_QUESTION);
  });
});

describe('asked what Nudge would do at the goal question', () => {
  const TOOK = "I'd increase revenue, so that's the goal this plan takes.";

  it('takes the revenue whispers and says it took that goal, with no classifier call', async () => {
    const { p, data, llm } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('would', s, 'Give me a plan for the week', 'c1');
    const r = await p.run('would', s, 'If you were me what would you do?', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('portfolio');
    expect(llm.calls).toBe(0);
    expect(data.asked.at(-1)).toEqual({ categories: ['Revenue'], fromRanking: false });
    expect(r.answer?.written.startsWith(TOOK)).toBe(true);
    expect(r.answer?.spoken.startsWith(TOOK)).toBe(true);
  });

  it('says the goal it took for a skip too, and nothing for a goal the rep picked', async () => {
    const { p } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('skip2', s, 'Give me a plan for the week', 'c1');
    const skipped = await p.run('skip2', s, 'you pick', 'c2');
    expect(skipped.answer?.written.startsWith(TOOK)).toBe(true);
    await p.run('skip2', s, 'Give me a plan for the week', 'c3');
    const picked = await p.run('skip2', s, 'Increase revenue', 'c4');
    expect(picked.answer?.written).not.toContain(TOOK);
  });

  it('answers the goal question and not the list still held from an earlier plan', async () => {
    const { p, data } = planPipeline();
    const s = scopeFromToken('dana');
    await p.run('held', s, 'Give me a plan for the week to recover price', 'c1');
    const asked = await p.run('held', s, 'Give me a plan for the week', 'c2');
    expect(asked.clarificationQuestion).toBe(PLAN_GOAL_QUESTION);
    const r = await p.run('held', s, 'If you were me what would you do?', 'c3');
    expect(r.intent).toBe('portfolio');
    expect(data.asked.at(-1)).toEqual({ categories: ['Revenue'], fromRanking: false });
    expect(r.answer?.written.startsWith(TOOK)).toBe(true);
  });
});
