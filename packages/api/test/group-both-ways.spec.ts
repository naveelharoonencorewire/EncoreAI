import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { viewForBothWays } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { ClassificationService } from '../src/classification/classification.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

// asked which groups drove growth and which declined, the answer shows both, with the declines in it and not held back as a follow-up

describe('a question asking both ways', () => {
  it('gets the view that shows both', () => {
    const q =
      'Which product groups drove their year-over-year growth, and which product groups declined? Show the dollar changes and comparison dates.';
    expect(viewForBothWays('growth', q)).toBe('drift');
    expect(viewForBothWays('decline', 'what went up and what went down')).toBe('drift');
  });

  it('reads a change that names no way as both ways', () => {
    expect(viewForBothWays('growth', 'Which product groups drove the change in sales at Whitten Solutions?')).toBe('drift');
    expect(viewForBothWays('growth', 'How did their sales change on last year, and which product groups drove the change?')).toBe('drift');
    expect(viewForBothWays('decline', 'which groups explain the difference on last year')).toBe('drift');
  });

  it('leaves a one-way question alone', () => {
    expect(viewForBothWays('growth', 'which groups are growing fastest')).toBe('growth');
    expect(viewForBothWays('decline', 'which groups have declined')).toBe('decline');
    expect(viewForBothWays('growth', 'what drove the growth, and how has it changed')).toBe('growth');
    expect(viewForBothWays('decline', 'what is behind the drop in sales')).toBe('decline');
    expect(viewForBothWays('growth', 'which groups grew the most')).toBe('growth');
  });

  it('reads the other part of a compound question the same way', async () => {
    class TrendThenGrowth extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'trend_facts',
          requiresClarification: false,
          entities: { ...c.entities, customerName: 'Williams Collective' },
          alsoAsked: [{ intent: 'group_performance', groupView: 'growth' }],
        };
      }
    }
    const ask = "How did Williams Collective's sales change on last year, and which product groups drove the change?";
    const state = new ConversationStateStore().getOrCreate('drove-the-change', scopeFromToken('dana'));
    const turn = await new ClassificationService(new TrendThenGrowth()).classify(ask, state);
    expect(turn.classification.alsoAsked).toEqual([{ intent: 'group_performance', groupView: 'drift' }]);
  });

  it('never moves a view that is not about direction', () => {
    expect(viewForBothWays('size', 'what grew and what fell among their largest groups')).toBe('size');
    expect(viewForBothWays('margin', 'margin up or down by group')).toBe('margin');
  });
});

// a group bought last year and not at all this year has no row in the annual group table, so read alone it hides the steepest declines
describe('the group read', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'data', 'sql', 'group-reads.ts'), 'utf8');
  const start = source.indexOf('async function getGroupPerformance(');
  const body = source.slice(start, source.indexOf('\nexport ', start + 1));

  it('finds the read it pins', () => {
    expect(start).toBeGreaterThan(-1);
  });

  it('adds the groups that fell to nothing from the trend table', () => {
    expect(body).toContain('UNION ALL');
    expect(body).toMatch(/FROM dbo\.WebTndProd t\s+WHERE t\.entity_id = @entityId AND t\.cust_id = @custId AND t\.PreviousYear > 0/);
    expect(body).toContain('NOT EXISTS (SELECT 1 FROM dbo.WebCustDiv d');
  });
});
