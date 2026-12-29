import { describe, it, expect } from 'vitest';
import { asksWhyTheyStopped, CAUSE_NOT_IN_DATA } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { pipeline as buildPipeline } from './support/pipeline';

// asked why an account stopped buying some items and whether a competitor has them, the answer says what the data cannot, not just the same list again

describe('a cause question about what fell away', () => {
  it('reads the words', () => {
    expect(
      asksWhyTheyStopped(
        'Why did DYNALECTRIC stop buying those five items? Are they buying them from a competitor, or is that only an inference?',
      ),
    ).toBe(true);
    expect(asksWhyTheyStopped('are they getting it from someone else now')).toBe(false);
    expect(asksWhyTheyStopped('are they buying it elsewhere')).toBe(true);
    expect(asksWhyTheyStopped('what have they stopped buying')).toBe(false);
  });

  it('says first that their data holds the stop and not the reason, then the list', async () => {
    const pipeline = buildPipeline();
    const r = await pipeline.run(
      'cause',
      scopeFromToken('dana'),
      'Why did Williams Collective stop buying the items they have stopped buying? Is it a competitor?',
      'c1',
    );
    // partial where a second half is offered beside it
    expect(['answered', 'partial']).toContain(r.outcome);
    const rows = (r.answer?.written ?? '').split('\n');
    expect(rows[1]).toBe(CAUSE_NOT_IN_DATA);
    expect(r.answer?.spoken.startsWith(CAUSE_NOT_IN_DATA)).toBe(true);
  });

  it('is told to voice the same words', () => {
    expect(buildRealtimeInstructions('en')).toContain(CAUSE_NOT_IN_DATA);
  });
});
