import { describe, it, expect } from 'vitest';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { researchAnswer } from '../src/research/research-answer';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { saidForTheLedger, SpokenLedger } from '../src/realtime/spoken-ledger';
import { router } from './support/pipeline';

// more spoken-path faults, each pinned where it is fixed

const NOW = new Date('2026-09-23T00:00:00.000Z');

const finding = (claim: string, url: string, tier: SourceTier = 'manufacturer'): ResearchFinding => ({
  claim,
  tier,
  sourceName: 'Rockwell Automation',
  url,
  publishedAt: '2026-01-01',
  fetchedAt: '2026-09-23T00:00:00.000Z',
});

// what a search returns for the comparison: one page per product and both the maker's own
const BOTH = [
  finding(
    'Rockwell Automation says most CompactLogix controllers are for small- and mid-size machine-level applications in a small footprint.',
    'https://literature.rockwellautomation.com/compactlogix.pdf',
  ),
  finding(
    'Rockwell Automation describes ControlLogix 5590 as chassis-based and configurable for standard, safety, redundancy or SIS applications.',
    'https://www.rockwellautomation.com/controllogix',
  ),
];

describe('a comparison is answered with both sides of it', () => {
  it('serves a claim for each product the search found, not only the strongest one', () => {
    const out = researchAnswer({
      subject: 'Rockwell CompactLogix and ControlLogix',
      needs: 'technical',
      findings: BOTH,
      now: NOW,
      question: "What's the difference between Rockwell CompactLogix and ControlLogix?",
    });
    expect(out.factualClaims).toHaveLength(2);
    expect(out.spoken).toContain('CompactLogix');
    expect(out.spoken).toContain('ControlLogix 5590');
  });

  it('still settles a single specification on the one best source', () => {
    const out = researchAnswer({
      subject: 'Rockwell ControlLogix',
      needs: 'technical',
      findings: BOTH,
      now: NOW,
      question: 'How much memory does a ControlLogix have?',
    });
    expect(out.factualClaims).toHaveLength(1);
  });
});

function service(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

const dana = scopeFromToken('dana');

const lookUp = (args: Record<string, unknown>) => ({ sessionId: 'v4', callId: 'c1', name: 'LookUpPublished', arguments: args });

describe('what a system pays back is answered from the trade whichever tool was reached for', () => {
  it('answers a payback question sent to the published route rather than searching for it', async () => {
    const out = await service().executeToolCall(
      dana,
      lookUp({ subject: 'LED high bays', asked: "What's a typical payback on upgrading to LED high bays in a warehouse?" }),
      'p1',
    );
    expect(out.result.outcome).toBe('answered');
    expect(out.spans.some((s) => s.stage === 'answer_gen')).toBe(true);
  });

  it('does the same where a maker is named, since a payback depends on the site and not on the maker page', async () => {
    const out = await service().executeToolCall(
      dana,
      lookUp({ subject: 'Lutron lighting controls', asked: "What's the typical payback on a Lutron lighting control system?" }),
      'p2',
    );
    expect(out.result.outcome).toBe('answered');
  });
});

describe('a model number the rep said is not an invented figure when it is said back', () => {
  const siemens = 'Siemens describes SIMATIC S7-1200 G2 for simple automation tasks.';

  it('counts the question as said on a published lookup, so "S7-1500" traces', () => {
    const ledger = new SpokenLedger();
    ledger.serve(
      's1',
      [siemens],
      saidForTheLedger('LookUpPublished', { asked: 'When should I use a Siemens S7-1200 instead of an S7-1500?' }, siemens),
    );
    const verdict = ledger.check('s1', 'I have nothing here on when to choose an S7-1500.');
    expect(verdict.unsupported).toEqual([]);
  });

  it('keeps a number the rep said about an account checked, since echoing it as their figure is the fault the alert exists for', () => {
    expect(saidForTheLedger('GetRevenueSummary', { asked: 'did they buy 500 units' }, 'Williams Collective orders: 340.')).not.toContain(
      '500',
    );
  });
});

describe('the source choice is not put when the words already made it', () => {
  it('does not ask figures or published when the rep asked for a briefing and their industry', async () => {
    const out = await service().executeToolCall(
      dana,
      lookUp({ subject: 'Williams Collective', asked: 'Brief me on Williams Collective and what matters in their industry' }),
      'b1',
    );
    expect(out.result.outcome).not.toBe('clarify');
    expect(out.result.spoken).not.toContain('Do you want their figures');
  });

  it('still asks when the rep named the company and nothing else', async () => {
    const out = await service().executeToolCall(
      dana,
      lookUp({ subject: 'Williams Collective', asked: 'Tell me about Williams Collective' }),
      'b2',
    );
    expect(out.result.outcome).toBe('clarify');
  });
});
