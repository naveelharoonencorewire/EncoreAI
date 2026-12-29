import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, webLookupQuestion } from '@nudge/shared';
import type { RealtimeToolCallRequest, RealtimeToolCallResult } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// holds the figure list to its contract, which cannot prove the model obeys it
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

function call(name: string, args: RealtimeToolCallRequest['arguments'] = {}): Promise<RealtimeToolCallResult> {
  const req: RealtimeToolCallRequest = {
    sessionId: 's',
    callId: 'c1',
    name,
    arguments: { customerName: 'Williams Collective', ...args },
  };
  return service()
    .executeToolCall(scopeFromToken('dana'), req, randomUUID())
    .then((r) => r.result);
}

// every number-like token in a string, the way a rep would hear it
function numbersIn(text: string): string[] {
  return text.match(/-?\$?[\d][\d,]*(?:\.\d+)?%?/g) ?? [];
}

describe('every answered tool result ships the figures it is allowed to say', () => {
  it.each([
    ['GetRevenueSummary', { focus: 'orders' }],
    ['GetCustomerTrend', {}],
    ['GetCustomerItems', { sort: 'units' }],
    ['GetCustomerReturns', {}],
    ['GetCustomerBriefing', {}],
  ])('%s', async (name, args) => {
    const r = await call(name, args);
    expect(r.outcome).toBe('answered');
    expect(r.figures.length).toBeGreaterThan(0);
  });

  it('pairs every figure with its own label, so a value cannot drift onto another', async () => {
    // "Product groups purchased: 10" read back as ten orders is what this shape prevents, the label travels with the value
    const r = await call('GetRevenueSummary', { focus: 'product_breadth' });
    for (const f of r.figures) expect(f).toMatch(/^.+: .+$/);
    expect(r.figures.some((f) => f.startsWith('Product groups purchased'))).toBe(true);
  });

  it('covers every number in the spoken answer, so nothing said is unlisted', async () => {
    // a figure that reaches the rep but is absent from the list gives the model nothing to copy from, so the rule cannot be followed
    const r = await call('GetRevenueSummary', { focus: 'orders' });
    const allowed = r.figures.join(' ');
    for (const n of numbersIn(r.spoken)) {
      expect(allowed).toContain(n);
    }
  });
});

describe('no figures are offered when no figures were served', () => {
  it('sends an empty list when the account is out of the rep territory', async () => {
    const svc = service();
    const ask = (arguments_: Record<string, unknown>, name = 'GetCustomerBriefing') =>
      svc
        .executeToolCall(scopeFromToken('dana'), { sessionId: 's', callId: 'c', name, arguments: arguments_ }, randomUUID())
        .then((x) => x.result);
    const asked = await ask({ customerName: 'Nobody Ltd', asked: 'tell me about Nobody Ltd', heard: 'tell me about Nobody Ltd' });
    expect(asked.written).toContain(webLookupQuestion('Nobody Ltd'));
    expect(asked.figures).toEqual([]);
    const r = await ask({ asked: 'yes', heard: 'yes' }, ASK_TOOL);
    expect(r.figures.filter((f) => !/isn't one of your accounts/.test(f))).toEqual([]);
    expect(r.spoken).toMatch(/^Nobody Ltd isn't one of your accounts/);
  });

  it('sends an empty list when the tool is not one Nudge has', async () => {
    const r = await call('DropTable');
    expect(r.outcome).toBe('unsupported');
    expect(r.figures).toEqual([]);
  });

  it('sends an empty list when a gated feed empties the bundle', async () => {
    // without the feed there are no figures to voice, and the model must not be able to infer that any existed
    const r = await service()
      .executeToolCall(
        scopeFromToken('priya'),
        {
          sessionId: 's',
          callId: 'c',
          name: 'GetWhispersByCategory',
          arguments: { customerName: 'Williams Collective', category: 'Pricing' },
        },
        randomUUID(),
      )
      .then((x) => x.result);
    expect(r.figures).toEqual([]);
    expect(JSON.stringify(r)).not.toContain('11.5%');
  });
});

describe('the instructions tell the model to copy figures, never compose them', () => {
  const text = buildRealtimeInstructions('en');

  it('points at the figures list by name', () => {
    expect(text).toContain('"figures"');
  });

  it('forbids the specific ways a spoken session gets it wrong', () => {
    expect(text.toLowerCase()).toContain('never estimate');
    expect(text.toLowerCase()).toContain('never round');
    // the label-swap rule, with the example that motivated it
    expect(text).toContain('it is NOT ten orders');
  });

  it('still allows rephrasing the words around the figures', () => {
    // the rule is meant to pin the numbers and leave the delivery alone
    expect(text).toContain('Frame freely; quote exactly.');
  });
});
