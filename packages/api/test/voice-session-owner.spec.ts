import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { RealtimeToolCallRequest, RealtimeToolCallResult } from '@nudge/shared';
import { RealtimeController, SESSION_NOT_YOURS } from '../src/realtime/realtime.controller';
import { SpokenLedger } from '../src/realtime/spoken-ledger';
import { VoiceSessionTracker } from '../src/realtime/voice-session.tracker';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { scopeFromToken } from '../src/auth/permission';
import type { RealtimeBroker } from '../src/realtime/realtime.broker';
import type { RealtimeService } from '../src/realtime/realtime.service';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import type { DiagnosticsLog } from '../src/common/diagnostics.log';

// a session id is whatever the browser sends, so only the rep who opened a session may end it or feed its figure check

const RESULT: RealtimeToolCallResult = {
  callId: 'k1',
  ok: true,
  outcome: 'answered',
  spoken: 'Sales were $600,000.',
  written: 'Sales were $600,000.',
  figures: ['Sales: $600,000'],
  asOf: null,
  refused: false,
};

function build(): {
  c: RealtimeController;
  ledger: SpokenLedger;
  grounding: GroundingMonitor;
  written: ReturnType<typeof vi.fn>;
  ran: ReturnType<typeof vi.fn>;
  logged: ReturnType<typeof vi.fn>;
} {
  const broker = { createSession: async () => ({ sessionId: 'S1', mode: 'fake', config: { tools: [], voice: null, language: null } }) };
  const written = vi.fn();
  const ran = vi.fn(async () => ({ result: RESULT, spans: [], custId: null }));
  const logged = vi.fn();
  const ledger = new SpokenLedger();
  const grounding = new GroundingMonitor();
  const c = new RealtimeController(
    broker as unknown as RealtimeBroker,
    { noteUtterance: () => false, forgetSession: () => {}, executeToolCall: ran } as unknown as RealtimeService,
    {
      recordBackgroundUsage: () => {},
      startRealtimeSession: () => {},
      endRealtimeSession: () => {},
      record: () => {},
      recordVoiceTurn: () => null,
      endLiveSession: () => {},
    } as unknown as TelemetryService,
    { append: logged } as unknown as TranscriptLog,
    ledger,
    new VoiceSessionTracker({ record: written }),
    grounding,
    { append: () => {} } as unknown as DiagnosticsLog,
  );
  return { c, ledger, grounding, written, ran, logged };
}

const CALL: RealtimeToolCallRequest = {
  sessionId: 'S1',
  callId: 'k1',
  name: 'GetRevenueSummary',
  arguments: { customerName: 'Williams Collective' },
};

describe("someone else's voice session", () => {
  it('cannot have usage attached by a different signed rep', async () => {
    const { c } = build();
    await c.session(scopeFromToken('priya'));
    expect(() =>
      c.recordTurn(scopeFromToken('marcus'), {
        sessionId: 'S1',
        turnId: 'turn-1',
        toolCalls: [],
        rateLimits: [],
      } as never),
    ).toThrow(ForbiddenException);
  });
  it("is not checked or counted from another rep's transcript", async () => {
    const { c, ledger, grounding } = build();
    await c.session(scopeFromToken('priya'));
    ledger.serve('S1', ['Sales: $600,000']);
    c.logTranscript(scopeFromToken('marcus'), 'corr', {
      sessionId: 'S1',
      role: 'assistant',
      text: 'Sales were $999,999.',
      source: 'realtime_model',
    });
    expect(grounding.health().checkedTotal).toBe(0);
    // the owner's own line is still checked
    c.logTranscript(scopeFromToken('priya'), 'corr', {
      sessionId: 'S1',
      role: 'assistant',
      text: 'Sales were $600,000.',
      source: 'realtime_model',
    });
    expect(grounding.health().checkedTotal).toBe(1);
  });

  it('cannot be ended by another rep', async () => {
    const { c, written } = build();
    await c.session(scopeFromToken('priya'));
    c.end(scopeFromToken('marcus'), { sessionId: 'S1' });
    expect(written).not.toHaveBeenCalled();
    c.end(scopeFromToken('priya'), { sessionId: 'S1' });
    expect(written).toHaveBeenCalledTimes(1);
  });

  it("is not answered in, or written to, by another rep's tool call", async () => {
    const { c, ran, logged } = build();
    await c.session(scopeFromToken('priya'));
    const r = await c.toolCall(scopeFromToken('marcus'), 'corr', CALL);
    expect(r).toMatchObject({ callId: 'k1', ok: false, refused: true, spoken: SESSION_NOT_YOURS, figures: [] });
    expect(ran).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it('is answered in for the rep who opened it', async () => {
    const { c, ran } = build();
    await c.session(scopeFromToken('priya'));
    expect(await c.toolCall(scopeFromToken('priya'), 'corr', CALL)).toEqual({ ...RESULT, correlationId: 'corr' });
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('still answers under an id no session was opened with, as after a restart', async () => {
    const { c, ran } = build();
    expect(await c.toolCall(scopeFromToken('marcus'), 'corr', { ...CALL, sessionId: 'sim' })).toEqual({ ...RESULT, correlationId: 'corr' });
    expect(ran).toHaveBeenCalledTimes(1);
  });
});
