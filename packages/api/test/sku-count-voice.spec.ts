import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { SpokenLedger } from '../src/realtime/spoken-ledger';
import { VoiceSessionTracker } from '../src/realtime/voice-session.tracker';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import type { RealtimeBroker } from '../src/realtime/realtime.broker';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import type { DiagnosticsLog } from '../src/common/diagnostics.log';

// how many SKUs is the distinct items count, out loud as typed, and a name given after the spoken model asked for one answers the question it was asked for

const scope = scopeFromToken('dana');
const ITEMS = /Distinct items (?:purchased|bought) over the last two years/;

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    new ConversationStateStore(),
  );
}

async function call(svc: RealtimeService, name: string, args: RealtimeToolCallRequest['arguments'], session = 's1') {
  return (await svc.executeToolCall(scope, { sessionId: session, callId: randomUUID(), name, arguments: args }, randomUUID())).result;
}

describe('how many SKUs, whichever tool the spoken model reached for', () => {
  it('answers the distinct items when the product groups tool was called for a SKU count', async () => {
    const r = await call(voice(), 'GetCustomerProductGroups', {
      customerName: 'Williams Collective',
      heard: 'I asked for how many SKUs Williams Collective buys, not their profit.',
    });
    expect(r.written).toMatch(ITEMS);
    expect(r.written).not.toContain('Potential product groups');
  });

  it('answers the distinct items when the revenue summary was called with no focus', async () => {
    const r = await call(voice(), 'GetRevenueSummary', {
      customerName: 'Williams Collective',
      heard: 'How many SKUs does Williams Collective buy?',
    });
    expect(r.written).toMatch(ITEMS);
  });

  it('still names the groups when the groups were asked for', async () => {
    const r = await call(voice(), 'GetCustomerProductGroups', {
      customerName: 'Williams Collective',
      heard: 'Which product groups does Williams Collective buy?',
    });
    expect(r.written).not.toMatch(ITEMS);
  });

  it('keeps the groups beside the items when lines are asked for too', async () => {
    const r = await call(voice(), 'GetRevenueSummary', {
      customerName: 'Williams Collective',
      focus: 'product_breadth',
      heard: 'how many items does williams collective buy and how many lines',
    });
    expect(r.written).toMatch(ITEMS);
    expect(r.written).toContain('Potential product groups');
  });

  it('says no target is held only when a target was asked for', async () => {
    const svc = voice();
    const asked = await call(svc, 'GetRevenueSummary', {
      customerName: 'Williams Collective',
      focus: 'product_breadth',
      heard: 'How many SKUs should Williams Collective be buying?',
    });
    expect((asked.notCovered ?? []).join(' ')).toContain('a target for how many items');
    const counted = await call(svc, 'GetRevenueSummary', {
      customerName: 'Williams Collective',
      focus: 'product_breadth',
      heard: 'How many SKUs does Williams Collective buy?',
    });
    expect(counted.notCovered).toBeUndefined();
  });
});

describe('a name given after the spoken model asked for one', () => {
  function askedBack(svc: RealtimeService, heard: string, said: string, session = 's1'): boolean {
    svc.noteUtterance(scope, session, 'user', heard);
    return svc.noteUtterance(scope, session, 'assistant', said);
  }

  it('answers the SKU question asked before it, not the sales headline', async () => {
    const svc = voice();
    const held = askedBack(
      svc,
      'How many SKUs does Williams Collective buy?',
      'Which company do you mean? I need the account name exactly as you want it checked before I can look it up.',
    );
    expect(held).toBe(true);
    svc.noteUtterance(scope, 's1', 'user', 'Williams Collective.');
    const r = await call(svc, 'GetRevenueSummary', { customerName: 'Williams Collective', heard: 'Williams Collective.' });
    expect(r.written).toMatch(ITEMS);
  });

  it('answers product lines with the groups after "the company is", and no item target beside them', async () => {
    const svc = voice();
    askedBack(svc, 'How many product lines does this customer buy? How many should they be buying?', 'Which account do you mean?');
    const r = await call(svc, 'GetRevenueSummary', {
      customerName: 'Williams Collective',
      focus: 'product_breadth',
      heard: 'The company is Williams Collective.',
    });
    expect(r.written).toContain('Potential product groups');
    expect(r.written).not.toMatch(ITEMS);
    expect(r.notCovered).toBeUndefined();
  });

  it('holds nothing once a tool was called on those words, or when the model did not ask for a name', async () => {
    const svc = voice();
    svc.noteUtterance(scope, 's1', 'user', 'How many SKUs does Williams Collective buy?');
    await call(svc, 'GetRevenueSummary', { customerName: 'Williams Collective', heard: 'How many SKUs does Williams Collective buy?' });
    expect(svc.noteUtterance(scope, 's1', 'assistant', 'Which company do you mean?')).toBe(false);
    expect(askedBack(svc, 'Thanks, that is all.', 'Glad to help. Anything else?', 's2')).toBe(false);
    expect(svc.noteUtterance(scope, 's3', 'assistant', 'Which company do you mean?')).toBe(false);
  });

  it('keeps the question already held rather than the one asked after it', () => {
    const svc = voice();
    expect(askedBack(svc, 'How many product lines does this customer buy?', 'Which account do you mean?')).toBe(true);
    expect(askedBack(svc, 'The one we were just talking about.', "I don't have a customer name. Which account do you mean?")).toBe(false);
  });

  it('is held from the transcript lines the browser posts, for the rep who owns the session', async () => {
    const svc = voice();
    const c = new RealtimeController(
      {
        createSession: async () => ({ sessionId: 's9', mode: 'fake', config: { tools: [], voice: null, language: null } }),
      } as unknown as RealtimeBroker,
      svc,
      {
        recordBackgroundUsage: () => {},
        startRealtimeSession: () => {},
        endRealtimeSession: () => {},
        record: () => {},
        recordVoiceTurn: () => null,
      } as unknown as TelemetryService,
      { append: () => {} } as unknown as TranscriptLog,
      new SpokenLedger(),
      new VoiceSessionTracker({ record: () => {} }),
      new GroundingMonitor(),
      { append: () => {} } as unknown as DiagnosticsLog,
    );
    await c.session(scope);
    await c.logTranscript(scope, 'corr', {
      sessionId: 's9',
      role: 'user',
      text: 'How many SKUs does Williams Collective buy?',
      source: 'realtime_model',
    });
    await c.logTranscript(scope, 'corr', {
      sessionId: 's9',
      role: 'assistant',
      text: 'Which company do you mean?',
      source: 'realtime_model',
    });
    const r = await call(svc, 'GetRevenueSummary', { customerName: 'Williams Collective', heard: 'Williams Collective.' }, 's9');
    expect(r.written).toMatch(ITEMS);
  });
});
