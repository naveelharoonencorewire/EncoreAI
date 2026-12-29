import { describe, it, expect } from 'vitest';
import {
  SPOKEN_SECONDS_BUDGET,
  spokenSeconds,
  TRADE_ASIDE_HEADING,
  withTradeAside,
  tradeAsideSpoken,
  tradeQuestionFor,
  withBasis,
  splitBasis,
  splitSources,
} from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the classifier already names the trade half, so the pipeline answers it in the same turn, with nothing offered for a second
const BOTH = 'How is Williams Collective doing? What matters in their industry?';

describe('the trade half of a compound question is answered beside the figures', () => {
  it('answers both halves in one turn', async () => {
    const r = await pipeline().run('t1', scopeFromToken('dana'), BOTH, 'c1');
    expect(r.answer?.written).toContain(TRADE_ASIDE_HEADING);
  });

  it('does not also offer the half it just answered', async () => {
    const r = await pipeline().run('t2', scopeFromToken('dana'), BOTH, 'c2');
    // asserted together, or the case passes for as long as the trade half is never recognised at all
    expect(r.answer?.written).toContain(TRADE_ASIDE_HEADING);
    expect(r.answer?.written ?? '').not.toContain('what is generally known about that kind of business');
    expect(r.outcome).toBe('answered');
  });

  it('keeps the figures that were served, since the aside is added and never substituted', async () => {
    const r = await pipeline().run('t3', scopeFromToken('dana'), BOTH, 'c3');
    expect((r.answer?.factualClaims ?? []).length).toBeGreaterThan(0);
  });

  it('stays inside the spoken budget, which is the whole reason the aside is trimmed rather than appended whole', async () => {
    const r = await pipeline().run('t4', scopeFromToken('dana'), BOTH, 'c4');
    expect(spokenSeconds(r.answer?.spoken ?? '')).toBeLessThan(SPOKEN_SECONDS_BUDGET);
  });

  it('answers a half that is not the trade under the first, as any other part', async () => {
    const r = await pipeline().run(
      't5',
      scopeFromToken('dana'),
      'What are the largest product groups for Williams Collective? What are their best selling items?',
      'c5',
    );
    expect(r.answer?.written).toContain('top items by sales');
    expect(r.answer?.written).not.toContain('You also asked about');
  });

  it('adds nothing to a question that was only about the trade', async () => {
    const r = await pipeline().run('t6', scopeFromToken('dana'), 'what is the typical payback on a lighting control system', 'c6');
    expect(r.intent).toBe('industry_knowledge');
    expect(r.answer?.written ?? '').not.toContain(TRADE_ASIDE_HEADING);
  });
});

describe('the two regimes are kept apart in the text itself', () => {
  it('labels the trade half rather than letting the pill badge the figures too', () => {
    const out = withTradeAside('Their sales were $100.', withBasis('Plants of this kind run compressed air.'));
    expect(out).toContain(TRADE_ASIDE_HEADING);
    // the basis line is the browser pill for a whole answer, so it cannot ride along on one that is half their own figures
    expect(out).not.toContain('Basis:');
  });

  it('leaves the answer alone when the trade half came back empty', () => {
    expect(withTradeAside('Their sales were $100.', '')).toBe('Their sales were $100.');
  });

  it('goes above the sources block, since everything under that heading is read as a link and never shown', () => {
    const research = ['- They opened a plant.', '', 'Sources:', '- a page: https://example.com/a'].join('\n');
    const out = withTradeAside(research, withBasis('Plants of this kind run compressed air.'));
    expect(splitSources(out).body).toContain(TRADE_ASIDE_HEADING);
    expect(splitSources(out).sources).toHaveLength(1);
  });

  it('goes above the basis row of an answer that carries one, since the screen shows nothing past it', () => {
    const held = withBasis('Their Lighting is down on last year.', 'A recommendation from their own figures');
    const out = withTradeAside(held, withBasis('Lutron and Acuity lead lighting control.'));
    const shown = splitBasis(splitSources(out).body);
    expect(shown.body).toContain(TRADE_ASIDE_HEADING);
    expect(shown.body).toContain('Lutron and Acuity lead lighting control.');
    expect(shown.basis).toBe('A recommendation from their own figures');
  });

  it('takes whole sentences of the trade half and only as many as the budget has room for', () => {
    const said = `${'word '.repeat(100)}.`;
    const trade = 'One sentence here. Two sentences here. Three sentences here.';
    const kept = tradeAsideSpoken(said, trade);
    expect(kept.endsWith('.')).toBe(true);
    expect(spokenSeconds(`${said} ${kept}`)).toBeLessThan(SPOKEN_SECONDS_BUDGET);
  });

  it('says nothing out loud when the answer already fills the budget, since a cut sentence is worse than none', () => {
    const said = `${'word '.repeat(200)}.`;
    expect(tradeAsideSpoken(said, 'One sentence here. Two sentences here.')).toBe('');
  });
});

const TYPE = 'Panel Builder-Industrial Machinery';

describe('the trade half never makes a claim about the account itself', () => {
  // asked about the company by name it can answer "I-AUTOMATION is in the industrial automation world", which no source carries
  it('takes the account name out of the question it is asked', () => {
    const q = tradeQuestionFor('brief me on I-AUTOMATION and what matters in their industry', ['I-AUTOMATION'], TYPE);
    expect(q).not.toContain('I-AUTOMATION');
  });

  it('names the kind of business instead, which is the only thing this regime may answer about', () => {
    const q = tradeQuestionFor('brief me on I-AUTOMATION and what matters in their industry', ['I-AUTOMATION'], TYPE);
    expect(q).toContain(TYPE);
  });

  it('matches the name however the rep capitalised it', () => {
    const q = tradeQuestionFor('what matters in the industry i-automation is in', ['I-AUTOMATION'], TYPE);
    expect((q ?? '').toLowerCase()).not.toContain('i-automation');
  });

  it('takes out the shorter name the rep used as well as the one the records carry', () => {
    // their records say Williams Collective and the rep typed Williams, so replacing only the resolved name leaves a real company in an unsourced answer
    const q = tradeQuestionFor('what matters in the industry Williams is in', ['Williams Collective', 'Williams'], TYPE);
    expect(q).not.toContain('Williams');
  });

  it('leaves a question alone when no account was in play', () => {
    const asked = 'what is the typical payback on a lighting control system';
    expect(tradeQuestionFor(asked, [null], null)).toBe(asked);
  });

  it('refuses to build a question when the company has to come out and nothing is known about its trade', () => {
    // what is left asks about no kind of business at all, so an answer to it would be filler wearing the general-knowledge badge
    expect(tradeQuestionFor('what is the latest news on Watertronics? What matters in their industry?', ['Watertronics'], null)).toBeNull();
  });

  it('asks for the trade half only, since left alone it answers the other half as well', () => {
    // left alone it can open with "I cannot confirm the latest news on I-AUTOMATION", about a company it was given nothing on
    const q = tradeQuestionFor('what is the latest news on I-AUTOMATION? What matters in their industry?', ['I-AUTOMATION'], TYPE);
    expect(q).toContain('say nothing about the company itself');
  });
});

describe('the trade half is an extra and can never cost the rep the answer', () => {
  function pipelineWhoseTradeThrows(): PipelineService {
    const llm = new FakeLlmProvider();
    // the model behind this half is a separate call, and a 503 on it must not replace a validated answer with the data-outage line
    llm.industry = async () => {
      throw new Error('openai 503');
    };
    return pipeline({ llm });
  }

  it('answers the half it did build when the trade model fails', async () => {
    const r = await pipelineWhoseTradeThrows().run('t7', scopeFromToken('dana'), BOTH, 'c7');
    expect(r.outcome).not.toBe('error');
    expect((r.answer?.factualClaims ?? []).length).toBeGreaterThan(0);
  });

  it('offers the half it could not answer rather than dropping it in silence', async () => {
    const r = await pipelineWhoseTradeThrows().run('t8', scopeFromToken('dana'), BOTH, 'c8');
    expect(r.answer?.written).toContain('You also asked about');
    expect(r.answer?.written ?? '').not.toContain(TRADE_ASIDE_HEADING);
  });
});
