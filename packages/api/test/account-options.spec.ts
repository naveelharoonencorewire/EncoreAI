import { describe, it, expect } from 'vitest';
import { accountOptionIn, onlyAName } from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline as buildPipeline } from './support/pipeline';

const OPTIONS = ['Briefing', 'Revenue opportunities', 'Operational concerns', 'Pricing', 'Trends'];

// the live model reads a bare account name as a briefing
class BareIsBriefing extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (/^williams collective$/i.test(req.text.trim()))
      return {
        ...c,
        intent: 'customer_briefing',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    return c;
  }
}

function pipeline(): PipelineService {
  return buildPipeline({ llm: new BareIsBriefing() });
}

describe('a bare account name is offered what to look at', () => {
  it('reads a name on its own, and the five picks in the words a rep uses', () => {
    expect(onlyAName('whitten solutions')).toBe(true);
    expect(onlyAName('Hidalgo')).toBe(true);
    expect(onlyAName('tell me about hidalgo innovations')).toBe(false);
    expect(onlyAName('hidalgo sales last year')).toBe(false);
    expect(onlyAName('ok chat ima call on adkins sysem')).toBe(false);
    expect(onlyAName("Let's look at Singleton")).toBe(false);
    expect(onlyAName('breaf me on 3b supply', ['3B SUPPLY'])).toBe(false);
    expect(onlyAName('3b supply', ['3B SUPPLY', '3B SUPPLY (account 311807-01)'])).toBe(true);
    expect(onlyAName('whiten solutions', ['Whitten Solutions'])).toBe(true);
    expect(accountOptionIn('Revenue opportunities')).toEqual({ intent: 'revenue' });
    expect(accountOptionIn('operational concerns')).toEqual({ intent: 'operations' });
    expect(accountOptionIn('Briefing')).toEqual({ intent: 'customer_briefing' });
    expect(accountOptionIn('pricing.')).toEqual({ intent: 'pricing' });
    expect(accountOptionIn('trends')).toEqual({ intent: 'trending' });
    expect(accountOptionIn('what are their sales')).toBeNull();
  });

  it('offers the five for a name typed in full, then answers the one picked about that account', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    const asked = await p.run('typed', s, 'williams collective', 'c1');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe('What would you like to know about Williams Collective?');
    expect(asked.clarificationOptions).toEqual(OPTIONS);
    const picked = await p.run('typed', s, 'Revenue opportunities', 'c2');
    expect(picked.outcome).toBe('answered');
    expect(picked.intent).toBe('revenue');
    expect(picked.resolvedCustomerName).toBe('Williams Collective');
  });

  it('answers a briefing picked, and lets a question asked instead of a pick go through as asked', async () => {
    const p = pipeline();
    const s = scopeFromToken('dana');
    await p.run('brief', s, 'williams collective', 'c1');
    const brief = await p.run('brief', s, 'Briefing', 'c2');
    expect(brief.outcome).toBe('answered');
    expect(brief.intent).toBe('customer_briefing');
    expect(brief.resolvedCustomerName).toBe('Williams Collective');
    const other = pipeline();
    await other.run('other', s, 'williams collective', 'c1');
    const asked = await other.run('other', s, "What were Williams Collective's sales last year?", 'c2');
    expect(asked.outcome).toBe('answered');
    expect(asked.resolvedCustomerName).toBe('Williams Collective');
  });

  it('still briefs a name asked about in a sentence', async () => {
    const r = await pipeline().run('sentence', scopeFromToken('dana'), 'Brief me on Williams Collective', 'c1');
    expect(r.outcome).toBe('answered');
  });
});
