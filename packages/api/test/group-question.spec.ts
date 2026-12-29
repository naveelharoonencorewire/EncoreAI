import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { QUESTION_NOTE } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

// asked for the group falling most and one question to put to the customer, the answer carries the question as well as the groups

class ReadsADecline extends FakeLlmProvider {
  constructor(private readonly alsoBriefing = false) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'group_performance',
      groupView: 'decline',
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: 'Williams Collective' },
      ...(this.alsoBriefing ? { alsoAsked: [{ intent: 'customer_briefing' as const }] } : {}),
    };
  }
}

function pipeline(alsoBriefing = false): PipelineService {
  const llm = new ReadsADecline(alsoBriefing);
  return buildPipeline({ llm });
}

describe('a group answer with a question asked for', () => {
  it('adds one question with no figure, marked as a suggestion', async () => {
    const r = await pipeline().run(
      randomUUID(),
      scopeFromToken('dana'),
      'For Williams Collective, identify the product group with the largest year-over-year sales decline, with prior sales and percent change, and one question I should ask the customer.',
      'c1',
    );
    expect(r.tool).toBe('GetProductGroupPerformance');
    const written = r.answer?.written ?? '';
    const ask = written.split('**A question to ask:** ')[1]?.split('\n')[0] ?? '';
    expect(ask.length).toBeGreaterThan(0);
    expect(ask).not.toMatch(/\$|\d/);
    expect(written).toContain(QUESTION_NOTE);
    expect(written).toContain('Change on last year in percent');
  });

  it('offers nothing after it when the question was also read as a second ask', async () => {
    const r = await pipeline(true).run(
      randomUUID(),
      scopeFromToken('dana'),
      'For Williams Collective, identify the product group with the largest year-over-year sales decline and one question I should ask the customer.',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('**A question to ask:**');
    expect(r.answer?.written ?? '').not.toMatch(/You also asked/);
  });

  it('adds nothing when no question was asked for', async () => {
    const r = await pipeline().run(randomUUID(), scopeFromToken('dana'), 'Which product groups are falling for Williams Collective?', 'c1');
    expect(r.answer?.written ?? '').not.toContain('**A question to ask:**');
  });
});
