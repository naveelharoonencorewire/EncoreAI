import { describe, it, expect } from 'vitest';
import { MONTHLY_FEED_TITLE } from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// what happened last month is the total and which lines moved, and their monthly channels are exactly that

const ask = (text: string, session: string): ReturnType<PipelineService['run']> =>
  pipeline().run(session, scopeFromToken('dana'), text, 'corr');

const MONTH = 'What happened last month with Williams Collective?';
const FEED = 'Give me the monthly whispers for Williams Collective';

describe('a month question is answered with the figures and the feed', () => {
  it('carries both when the rep asked for the figures', async () => {
    const r = await ask(MONTH, 'm1');
    const w = r.answer?.written ?? '';
    expect(w).toContain('Sales in the last month');
    expect(w).toContain(MONTHLY_FEED_TITLE);
    expect(w).toContain('Sales of Lighting fell to $2,900');
  });

  // their SMS product separates these with a menu code and a conversation has no menu, so neither way of asking may lose half the answer
  it('gives the same answer whichever way the question is routed', async () => {
    const figures = await ask(MONTH, 'm2');
    const feed = await ask(FEED, 'm3');
    expect(feed.answer?.written).toBe(figures.answer?.written);
    expect(feed.answer?.spoken).toBe(figures.answer?.spoken);
  });

  it('speaks one of them and ends there, since the closing line is not said', async () => {
    const r = await ask(MONTH, 'm4');
    const spoken = r.answer?.spoken ?? '';
    expect(spoken).toContain('Lighting fell to $2,900');
    // the reading is still computed for a rep who asks for it, it is never spoken
    const closing = r.answer?.framing?.recommendedAction ?? '';
    expect(closing).not.toBe('');
    expect(spoken).not.toContain(closing);
    // one out loud, three on the screen
    expect(spoken).not.toContain('Wire Management');
  });

  it('leaves a longer window alone, since their monthly channels are computed against the closed month', async () => {
    const r = await ask('What did Williams Collective buy in the last six months?', 'm5');
    expect(r.answer?.written ?? '').not.toContain(MONTHLY_FEED_TITLE);
  });

  // a rep who cannot see the feed gets the figures, not a refusal and not somebody else's whispers
  it('says nothing about the feed when the rep is not allowed it', async () => {
    const p = pipeline();
    const scope = { ...scopeFromToken('dana'), allowedCategories: ['Revenue' as const] };
    const r = await p.run('m6', scope, MONTH, 'corr');
    expect(r.answer?.written ?? '').toContain('Sales in the last month');
    expect(r.answer?.written ?? '').not.toContain(MONTHLY_FEED_TITLE);
  });
});
