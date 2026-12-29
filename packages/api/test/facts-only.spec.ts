import { describe, it, expect } from 'vitest';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// an answer read out of their own tables delivers the figures and stops, since the coaching belongs to the trade regime

const ask = (text: string, session = 'facts'): ReturnType<PipelineService['run']> =>
  pipeline().run(session, scopeFromToken('dana'), text, 'corr');

const TABLE_BACKED = [
  'How many orders has Williams Collective placed?',
  'Give me a briefing on Williams Collective',
  'How is Williams Collective trending?',
  'What are the best selling items for Williams Collective?',
  'What product groups does Williams Collective buy?',
  'What are their largest product groups?',
];

describe('an answer from their own tables ends on the figures', () => {
  it('never writes the closing observation into the answer', async () => {
    for (const q of TABLE_BACKED) {
      const r = await ask(q, `written-${q}`);
      const closing = r.answer?.framing?.recommendedAction;
      if (!closing) continue;
      expect(r.answer!.written, q).not.toContain(closing);
    }
  });

  it('never speaks it either, since a rep driving gets the same answer', async () => {
    for (const q of TABLE_BACKED) {
      const r = await ask(q, `spoken-${q}`);
      const closing = r.answer?.framing?.recommendedAction;
      if (!closing) continue;
      expect(r.answer!.spoken, q).not.toContain(closing);
    }
  });

  // the reading is still worked out and still free, it is just not volunteered, so asking for it costs no model call
  it('still computes the reading for a rep who asks for it', async () => {
    const r = await ask('How many orders has Williams Collective placed?');
    expect(r.answer?.framing?.recommendedAction).toBeTruthy();
    expect(r.answer?.framing?.whyItMatters).toBeTruthy();
  });

  // one pipeline across both turns, since the reading is held in conversation state and a fresh one would not have it
  it('hands the whole block back when the rep asks why it matters', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('why-it-matters', scope, 'How many orders has Williams Collective placed?', 'corr');
    const r = await p.run('why-it-matters', scope, 'why does that matter', 'corr');
    expect(r.answer?.written).toContain('Why it matters');
  });

  it('still ends the figures with a figure rather than an empty line', async () => {
    const r = await ask('How many orders has Williams Collective placed?');
    const rows = r.answer!.written.split('\n').filter((x) => x.trim().length > 0);
    expect(rows[rows.length - 1].startsWith('- ')).toBe(true);
  });
});
