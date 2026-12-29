import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { webLookupQuestion } from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import type { ResearchProvider } from '../src/research/research.provider';
import { pipeline } from './support/pipeline';

// after research on one of their own accounts, the next question about it must not get "which customer would you like"

const scope = scopeFromToken('dana');

describe('an account researched is an account still in play', () => {
  it('answers the next question without asking which customer', async () => {
    const p = pipeline();
    const first = await p.run('r1', scope, 'any news about Williams Collective', randomUUID());
    expect(first.intent).toBe('research');

    const next = await p.run('r1', scope, 'give me their opportunities', randomUUID());
    expect(next.outcome).not.toBe('clarify');
    expect(next.clarificationQuestion).toBeNull();
    expect(next.resolvedCustomerName).toBe('Williams Collective');
  });

  it('leaves nothing in play when the subject is not one of their accounts', async () => {
    // researching a prospect is legitimate, and it must not put a company they do not hold into the account slot
    const p = pipeline();
    await p.run('r2', scope, 'any news about Fictional Holdings PLC', randomUUID());
    const next = await p.run('r2', scope, 'give me their opportunities', randomUUID());
    expect(next.resolvedCustomerName).not.toBe('Fictional Holdings PLC');
  });
});

describe('naming an account they do not hold says so', () => {
  it('does not ask the same question again when the answer was given', async () => {
    // asked which customer and given the name, the rep must not be asked which customer again
    const p = pipeline();
    const asked = await p.run('r3', scope, 'give me the opportunities', randomUUID());
    expect(asked.outcome).toBe('clarify');

    const webAsked = await p.run('r3', scope, 'GREENHECK FAN COMPANY', randomUUID());
    expect(webAsked.clarificationQuestion).toBe(webLookupQuestion('GREENHECK FAN COMPANY'));

    const replied = await p.run('r3', scope, 'yes', randomUUID());
    expect(replied.outcome).not.toBe('clarify');
    expect(replied.answer?.spoken).toMatch(/^GREENHECK FAN COMPANY isn't one of your accounts/);
  });
});

describe('researching a company they do not hold says so', () => {
  // the default provider looks nothing up, so this one serves a finding and lets the branch run to the end
  const found: ResearchProvider = {
    look: async () => ({
      findings: [
        {
          claim: 'They opened a second plant.',
          tier: 'trade_press' as const,
          sourceName: 'Packaging World',
          url: 'https://www.packworld.com/a',
          publishedAt: null,
          fetchedAt: new Date().toISOString(),
        },
      ],
      message: null,
    }),
    explain: async () => null,
  };

  function withResearch(): PipelineService {
    return pipeline({ research: found });
  }

  it('adds a line rather than leaving the rep to work out why the follow-up failed', async () => {
    const r = await withResearch().run('r4', scope, 'any news about Fictional Holdings PLC', randomUUID());
    expect(r.answer?.spoken ?? '').toContain('not one of your accounts');
  });

  it('says nothing of the kind about an account they do hold', async () => {
    const r = await withResearch().run('r5', scope, 'any news about Williams Collective', randomUUID());
    expect(r.answer?.spoken ?? '').not.toContain('not one of your accounts');
  });
});
