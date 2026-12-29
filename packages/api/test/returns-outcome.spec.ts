import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import type { MetricFact } from '@nudge/shared';
import { pipeline } from './support/pipeline';

// WebOpsRtn can be empty, and then every returns question takes this path
class NoReturnsProvider extends MockDataProvider {
  async getReturns(): Promise<MetricFact[]> {
    return [];
  }
}

function pipelineOver(data: MockDataProvider): PipelineService {
  return pipeline({ data });
}

const ASK = 'how many returns has Williams Collective made?';

describe('a returns question with no returns data', () => {
  it('records not_found rather than answered', async () => {
    // the outcome drives the interaction log, and counting these as answers inflates the main metric
    const r = await pipelineOver(new NoReturnsProvider()).run('no-returns', scopeFromToken('dana'), ASK, 'corr-1');
    expect(r.tool).toBe('GetCustomerReturns');
    expect(r.outcome).toBe('not_found');
  });

  it('still tells the rep plainly that the figures are missing', async () => {
    const r = await pipelineOver(new NoReturnsProvider()).run('no-returns-text', scopeFromToken('dana'), ASK, 'corr-2');
    expect(r.answer?.written).toContain("I don't have returns figures");
    expect(r.answer?.factualClaims).toHaveLength(0);
  });

  it('still answers when the figures are there', async () => {
    const r = await pipelineOver(new MockDataProvider()).run('has-returns', scopeFromToken('dana'), ASK, 'corr-3');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.factualClaims.length).toBeGreaterThan(0);
  });
});
