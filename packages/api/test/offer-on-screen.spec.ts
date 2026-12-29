import { describe, it, expect } from 'vitest';
import { splitSources } from '@nudge/shared';
import type { FollowUp, ResearchFinding, SourceTier } from '@nudge/shared';
import { researchAnswer } from '../src/research/research-answer';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';

// everything past the sources heading is read as a link row and dropped, so an offer appended after it is spoken and never seen

const NOW = new Date('2026-08-04T00:00:00.000Z');

const finding = (tier: SourceTier): ResearchFinding => ({
  claim: 'rated to 600 volts',
  tier,
  sourceName: `${tier} source`,
  url: `https://${tier}.invalid/page`,
  publishedAt: '2026-01-01',
  fetchedAt: '2026-08-03T00:00:00.000Z',
});

const ASKS: FollowUp[] = [{ intent: 'revenue_facts', focus: 'orders' }];

function answers(): AnswerGenerationService {
  return new AnswerGenerationService(new FakeLlmProvider());
}

describe('the other half of the question is offered where the rep can read it', () => {
  const sourced = (): ReturnType<typeof researchAnswer> =>
    researchAnswer({ subject: 'a breaker', needs: 'technical', findings: [finding('manufacturer')], now: NOW });

  it('keeps the offer in the body of a sourced answer', () => {
    const offered = answers().withFollowUp(sourced(), ASKS);
    const body = splitSources(offered.written).body;
    expect(offered.written).toContain('You also asked');
    expect(body).toContain('You also asked');
  });

  it('does not lose the sources while moving the offer', () => {
    const offered = answers().withFollowUp(sourced(), ASKS);
    expect(splitSources(offered.written).sources).toHaveLength(1);
  });

  it('says it out loud as well', () => {
    const offered = answers().withFollowUp(sourced(), ASKS);
    expect(offered.spoken).toContain('You also asked');
  });
});
