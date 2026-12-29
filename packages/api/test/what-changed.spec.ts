import { describe, it, expect } from 'vitest';
import { asksBiggestConcern, asksMarginOverTime, asksOverTheLastMonth, asksWhatChanged } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { router } from './support/pipeline';

describe('the questions about what moved', () => {
  it('reads the concern, the changes, the month and margin over time from the words', () => {
    expect(asksBiggestConcern("What's my biggest concern with Whitten Solutions?")).toBe(true);
    expect(asksBiggestConcern('What should I worry about with them?')).toBe(true);
    expect(asksWhatChanged("What are the biggest changes in Whitten Solutions' business over the last year?")).toBe(true);
    expect(asksOverTheLastMonth('over the last month')).toBe(true);
    expect(asksOverTheLastMonth('over the last year')).toBe(false);
    expect(asksMarginOverTime('How is margin changing over time?')).toBe(true);
    expect(asksMarginOverTime("What's their margin?")).toBe(false);
  });
});

describe('the answers', () => {
  const data = new MockDataProvider();
  const tools = router(data);
  const answers = new AnswerGenerationService(new FakeLlmProvider());
  const scope = scopeFromToken('dana');
  const customer = { custId: scope.custIds[0], name: 'Williams Collective', customerType: null };

  it('leads with the biggest concern in plain text, so the page does not take it for the framing', async () => {
    const card = await tools.runScorecard({ customers: [customer], scope });
    const a = answers.withConcern(answers.scorecard(card, false, null, 'biggest concern'), card);
    expect(a.written.split('\n')[0]).toMatch(/^Biggest concern: /);
    expect(a.spoken).toMatch(/^Biggest concern: /);
  });

  it('gives margin for each calendar month, worked out from that month own sales and costs, and passes validation', async () => {
    const series = await tools.runMarginByMonth({ customer, scope });
    const a = answers.marginByMonth(series);
    expect(series.facts.length).toBeGreaterThan(0);
    expect(a.written).toMatch(/Gross margin in [A-Z][a-z]+ \d{4}: -?\d+\.\d%/);
    expect(new ValidationService().validateMetrics(a, series).ok).toBe(true);
  });

  it('heads the months with the year against the year before, the same figures a margin question gives', async () => {
    const series = await tools.runMarginByMonth({ customer, scope });
    const margin = await tools.runRevenue({ customer, scope, focus: 'margin' });
    const now = margin.facts.find((f) => f.key === 'gross_margin_pct')?.display;
    const before = margin.facts.find((f) => f.key === 'previous_gross_margin_pct')?.display;
    expect(now && before).toBeTruthy();
    const a = answers.marginByMonth(series);
    const lines = a.written.split('\n');
    const year = lines.findIndex((l) => l.startsWith(`Gross margin over the year: ${now}, against ${before} the year before`));
    const first = lines.findIndex((l) => /Gross margin in [A-Z][a-z]+ \d{4}/.test(l));
    expect(year).toBeGreaterThan(-1);
    expect(first).toBeGreaterThan(year);
    expect(a.factualClaims.some((c) => c.endsWith(`: ${before}`))).toBe(true);
    expect(new ValidationService().validateMetrics(a, series).ok).toBe(true);
  });

  it('gives a rep without the Pricing feed no margin at all', async () => {
    const priya = { ...scope, allowedCategories: ['Revenue' as const] };
    const series = await tools.runMarginByMonth({ customer, scope: priya });
    expect(series.facts).toEqual([]);
  });
});

describe('a net loss beside the biggest concern', () => {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const llm = new FakeLlmProvider();
  const tools = router(data, cache);
  const answers = new AnswerGenerationService(llm);
  const scope = scopeFromToken('dana');
  const williams = { custId: 1, name: 'Williams Collective', customerType: null };
  const loss = { value: -26064, display: '-$26,064' };

  it('says it on the line under the concern, which still leads', async () => {
    const card = await tools.runScorecard({ customers: [williams], scope });
    const a = answers.withConcern(answers.scorecard(card, false, null, 'biggest concern'), card, loss);
    const lines = a.written.split('\n');
    expect(lines[0]).toMatch(/^Biggest concern: /);
    expect(lines[1]).toBe('Data Whispers also shows them at a net loss over the year, net profit -$26,064.');
    expect(a.spoken).toContain('net profit -$26,064');
  });

  it('says nothing of net profit when it is not a loss', async () => {
    const card = await tools.runScorecard({ customers: [williams], scope });
    const a = answers.withConcern(answers.scorecard(card, false, null, 'biggest concern'), card, { value: 5000, display: '$5,000' });
    expect(a.written).not.toContain('net profit');
  });

  it('reads it through the pipeline and serves the figure it says', async () => {
    const pipeline = new PipelineService(
      new ClassificationService(llm),
      new EntityResolutionService(data, cache),
      tools,
      answers,
      new ValidationService(),
      new ConversationStateStore(),
    );
    const r = await pipeline.run('c39', scope, "What's my biggest concern with Williams Collective?", 'c39');
    expect(r.answer?.written).toMatch(/^Biggest concern: /);
    expect(r.answer?.written).toContain('net profit -$26,064');
    expect(r.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
  });

  it('leaves a rep without the Pricing feed without it', async () => {
    const pipeline = new PipelineService(
      new ClassificationService(llm),
      new EntityResolutionService(data, cache),
      tools,
      answers,
      new ValidationService(),
      new ConversationStateStore(),
    );
    const priya = { ...scope, allowedCategories: scope.allowedCategories.filter((c) => c !== 'Pricing') };
    const r = await pipeline.run('c39b', priya, "What's my biggest concern with Williams Collective?", 'c39b');
    expect(r.answer?.written ?? '').not.toContain('net profit');
  });
});
