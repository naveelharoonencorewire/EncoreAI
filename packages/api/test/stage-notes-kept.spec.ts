import { describe, it, expect } from 'vitest';
import type { StageSpan } from '@nudge/shared';
import { stageRecorder } from '../src/pipeline/stage-recorder';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the intent line used to replace whatever the classify step already said, so a trace lost why a turn was rerouted

describe('a note on a stage keeps the notes made before it', () => {
  it('adds a second note to the first rather than replacing it', async () => {
    const spans: StageSpan[] = [];
    const { timed, mark, annotate } = stageRecorder(spans, 'corr');
    await timed('classify', 'ok', () => null);
    mark('classify', 'ok', 'rerouted from the words');
    annotate('intent customer_briefing');
    annotate('intent customer_briefing');
    expect(spans[1].detail).toBe('rerouted from the words | intent customer_briefing');
    expect(spans[0].detail).toBeUndefined();
  });

  it('sets the note on a stage that has none', async () => {
    const spans: StageSpan[] = [];
    const { timed, annotate } = stageRecorder(spans, 'corr');
    annotate('nothing to note on');
    expect(spans).toEqual([]);
    await timed('tool', 'ok', () => null);
    annotate('GetCustomerTrend, 4 facts');
    expect(spans[0].detail).toBe('GetCustomerTrend, 4 facts');
  });

  it('keeps a reroute mark beside the intent on a whole turn', async () => {
    const r = await pipeline().run(
      'n1',
      scopeFromToken('dana'),
      'What product groups fell below their usual month for Williams Collective?',
      'corr',
    );
    const notes = r.spans.filter((s) => s.stage === 'classify' && s.detail).map((s) => s.detail ?? '');
    const routed = notes.find((d) => d.includes('intent '));
    expect(routed).toBeDefined();
    expect(routed).toMatch(/^.+ \| intent /);
  });
});
