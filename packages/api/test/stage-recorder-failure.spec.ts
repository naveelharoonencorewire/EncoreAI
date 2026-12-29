import { describe, expect, it, vi } from 'vitest';
import type { StageSpan } from '@nudge/shared';
import { failedStage, stageRecorder } from '../src/pipeline/stage-recorder';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a stage that throws is in the trace as itself, with how long it ran, never as a stage guessed from how far the turn got with no length

describe('a stage that throws', () => {
  it('carries its stage and running time on the error, and adds no span of its own', async () => {
    vi.useFakeTimers();
    const spans: StageSpan[] = [];
    const { timed } = stageRecorder(spans, 'c1');
    const caught = timed('resolve', 'ok', async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      throw new Error('Failed to connect to db.internal:1433 in 15000ms');
    }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1500);
    vi.useRealTimers();
    expect(failedStage(await caught)).toMatchObject({ stage: 'resolve', durationMs: 1500 });
    expect(spans).toEqual([]);
  });

  it('keeps the innermost stage when stages are nested', async () => {
    const { timed } = stageRecorder([], 'c2');
    const caught = await timed('tool', 'ok', () =>
      timed('answer_gen', 'ok', () => {
        throw new Error('openai 503');
      }),
    ).catch((e: unknown) => e);
    expect(failedStage(caught)?.stage).toBe('answer_gen');
  });

  it('puts the stage that failed in the trace of a turn that fails', async () => {
    const data = new MockDataProvider();
    for (const key of Object.getOwnPropertyNames(MockDataProvider.prototype)) {
      if (key === 'constructor') continue;
      (data as unknown as Record<string, unknown>)[key] = () => {
        throw new Error('Failed to connect to db.internal:1433 in 15000ms');
      };
    }
    const r = await pipeline({ llm: new FakeLlmProvider(), data }).run(
      's1',
      scopeFromToken('dana'),
      'brief me on Williams Collective',
      'c3',
    );
    const failed = r.spans.filter((s) => s.status === 'error');
    expect(r.outcome).toBe('error');
    expect(failed.map((s) => s.stage)).toEqual(['resolve']);
    expect(failed[0].detail).toBe('failed with Error, the reason is in the server log');
  });
});
