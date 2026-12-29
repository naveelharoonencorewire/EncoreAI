import { describe, it, expect } from 'vitest';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { TOPIC_GAPS, UNSUPPORTED_TOPICS } from '@nudge/shared';
import { pipeline } from './support/pipeline';

const ask = (text: string, session = 'guard'): ReturnType<PipelineService['run']> =>
  pipeline().run(session, scopeFromToken('dana'), text, 'corr');

describe('a question naming something no tool holds', () => {
  it('says what is missing instead of passing off the category whispers as the answer', async () => {
    // this can route to pricing and come back with margin opportunity text, which reads exactly like an answer to the question asked
    const r = await ask('Is my SPA correct for Williams Collective?');
    expect(r.answer?.written).toContain(TOPIC_GAPS.spa_arrangement.asked);
    expect(r.answer?.written).toContain(TOPIC_GAPS.spa_arrangement.verifyIn);
  });

  it('records partial rather than answered, so the log does not count it as a clean answer', async () => {
    const r = await ask("What's being overridden for Williams Collective?");
    expect(r.outcome).toBe('partial');
  });

  it('still serves the facts it does hold rather than refusing outright', async () => {
    // the framework asks for what is known AND what must be verified, so a bare refusal would throw away real figures
    const r = await ask('Is my SPA correct for Williams Collective?');
    expect(r.answer?.factualClaims.length).toBeGreaterThan(0);
  });

  it('leaves an ordinary question completely alone', async () => {
    const r = await ask('How many orders has Williams Collective placed?');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain("you'd need to check");
  });

  it('adds no figure of its own, so every number still traces to a served fact', async () => {
    const r = await ask('Is my SPA correct for Williams Collective?');
    const caveat = r.answer!.written.split('\n\n').pop() ?? '';
    expect(caveat).not.toMatch(/\d/);
  });

  it('speaks the caveat too, since the voice rep never sees the written form', async () => {
    const r = await ask('Is my SPA correct for Williams Collective?');
    expect(r.answer?.spoken).toContain(TOPIC_GAPS.spa_arrangement.asked);
  });

  // net profit must not be refused as held nowhere beside a whisper of theirs stating it, since their profitability table holds it
  it('answers net profit from their profitability table rather than disowning it', async () => {
    const r = await ask("What's the net profit for Williams Collective?");
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('Net profit');
    expect(r.answer?.written).toContain('-$26,064');
    expect(r.answer?.written).not.toContain("I don't have their net profit");
  });
});

describe('a topic the model invented', () => {
  it('is ignored rather than looked up, since an unknown key would throw on the way to the rep', async () => {
    // the model can answer product_groups, which is an intent name and not a topic at all
    class InventsATopic extends FakeLlmProvider {
      async classify(input: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(input);
        return { ...c, unsupportedTopic: 'product_groups' as never };
      }
    }
    const llm = new InventsATopic();
    const p = pipeline({ llm });
    const r = await p.run('invented', scopeFromToken('dana'), 'How many orders has Williams Collective placed?', 'corr');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).not.toContain('undefined');
  });
});

describe('the gap registry', () => {
  it('has speakable wording for every topic and never smuggles a figure in', () => {
    for (const topic of UNSUPPORTED_TOPICS) {
      const gap = TOPIC_GAPS[topic];
      expect(gap.asked.length).toBeGreaterThan(0);
      expect(gap.verifyIn.length).toBeGreaterThan(0);
      expect(`${gap.asked} ${gap.verifyIn}`).not.toMatch(/\d/);
    }
  });
});
