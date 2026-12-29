import { describe, expect, it } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';
import { NO_SEPARATE_CHARTS } from '../src/pipeline/chart-request';

const scope = scopeFromToken('dana');

describe('unsupported visual requests', () => {
  it.each([
    'Show a visual for margin and then a separate visual for product.',
    'Show me a visual for one of each, one for sales trend and one for product performance.',
  ])('states the single-chart limit before looking up a compound chart request: %s', async (words) => {
    const p = pipeline();
    await p.run('separate', scope, 'Show monthly sales for Williams Collective', 'first');
    const result = await p.run('separate', scope, words, 'next', undefined, { heard: words });
    expect(result.outcome).toBe('unsupported');
    expect(result.answer?.written).toBe(NO_SEPARATE_CHARTS);
    expect(result.answer?.chart).toBeUndefined();
    expect(result.tool).toBeNull();
    expect(result.llmCalls).toHaveLength(0);
    const retry = await p.run('separate', scope, 'Visualize that for me', 'retry');
    expect(retry.answer?.chart?.points).toHaveLength(12);
  });

  it.each([false, true])('explains an unavailable opportunity chart without repeating the answer (voice %s)', async (voice) => {
    const p = pipeline();
    await p.run('opportunities', scope, 'What are the revenue opportunities for Williams Collective?', 'first');
    const result = await p.run(
      'opportunities',
      scope,
      'Can you visualize my largest opportunities for me?',
      'next',
      undefined,
      voice ? {} : undefined,
    );
    expect(result.outcome, result.intent).toBe('unsupported');
    expect(result.answer?.written, result.intent).toMatch(/opportunity summaries.*not.*supported|opportunity summaries.*aren't supported/i);
    expect(result.answer?.written).not.toContain('$');
    expect(result.answer?.written).not.toContain('Williams Collective');
    expect(result.answer?.written).toBe(result.answer?.spoken);
    expect(result.answer?.chart).toBeUndefined();
    expect(result.answer?.availableChart).toBeUndefined();
  });

  it('gives a single specific explanation for unsupported process diagrams', async () => {
    const result = await pipeline().run('diagram', scope, 'Visualize a continuous-process plant diagram', 'diagram');
    expect(result.outcome).toBe('unsupported');
    expect(result.answer?.written).toContain('process diagrams are not supported');
    expect(result.answer?.written).not.toContain('two valid data points');
    expect(result.answer?.written).toBe(result.answer?.spoken);
    expect(result.llmCalls).toHaveLength(0);
  });

  it('explains a bare visualization follow-up to an opportunity answer without another lookup', async () => {
    const p = pipeline();
    await p.run('bare', scope, 'What are the revenue opportunities for Williams Collective?', 'first');
    const result = await p.run('bare', scope, 'Visualize that for me', 'next');
    expect(result.outcome).toBe('unsupported');
    expect(result.answer?.written).toContain("Opportunity summaries aren't supported as charts yet");
    expect(result.answer?.written).not.toContain('$');
    expect(result.tool).toBeNull();
    expect(result.llmCalls).toHaveLength(0);
  });
});
