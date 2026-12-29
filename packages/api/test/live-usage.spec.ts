import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { scopeFromToken } from '../src/auth/permission';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { VoiceSessionTracker } from '../src/realtime/voice-session.tracker';
import { SpokenLedger } from '../src/realtime/spoken-ledger';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import type { RealtimeBroker } from '../src/realtime/realtime.broker';
import type { RealtimeService } from '../src/realtime/realtime.service';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import type { DiagnosticsLog } from '../src/common/diagnostics.log';

const session = { sessionId: 'live-1', providerSessionId: 'live_provider', model: 'gpt-live-1', voice: 'marin', sdp: 'answer' };
const report = { sessionId: session.sessionId, seconds: 900, final: true };
const scope = scopeFromToken('priya');

async function build() {
  const recordLiveUsage = vi.fn(() => session.sessionId);
  const startLiveSession = vi.fn();
  const endLiveSession = vi.fn();
  const waitForLiveUsage = vi.fn(async () => {});
  const diagnostics = vi.fn();
  const c = new RealtimeController(
    { createLiveSession: async () => session } as unknown as RealtimeBroker,
    { forgetSession: () => {} } as unknown as RealtimeService,
    { recordLiveUsage, startLiveSession, endLiveSession, waitForLiveUsage, endRealtimeSession: () => {} } as unknown as TelemetryService,
    { append: () => {} } as unknown as TranscriptLog,
    new SpokenLedger(),
    new VoiceSessionTracker({ record: () => {} }),
    new GroundingMonitor(),
    { append: diagnostics } as unknown as DiagnosticsLog,
  );
  await c.liveSession(scope, { sdp: 'offer' });
  return { c, recordLiveUsage, startLiveSession, endLiveSession, waitForLiveUsage, diagnostics };
}

describe('GPT-Live usage received from the browser', () => {
  it('records a session and prices reports only for its signed owner', async () => {
    const { c, recordLiveUsage, startLiveSession, endLiveSession, diagnostics } = await build();
    expect(startLiveSession).toHaveBeenCalledWith(session, expect.objectContaining({ userId: scope.userId, entityId: scope.tenantId }), {});
    expect(await c.liveUsage(scope, report)).toEqual({ ok: true, traced: true });
    expect(recordLiveUsage).toHaveBeenCalledWith(report, expect.objectContaining({ userId: scope.userId, entityId: scope.tenantId }));
    expect(diagnostics).toHaveBeenCalledWith([expect.objectContaining({ data: { seconds: 900, final: true } })]);
    c.end(scope, { sessionId: session.sessionId });
    expect(endLiveSession).toHaveBeenCalled();
  });

  it('rejects another rep, tenant, unknown session and reports after the session has ended', async () => {
    const { c, recordLiveUsage } = await build();
    for (const caller of [scopeFromToken('marcus'), { ...scope, tenantId: 'another' }])
      expect(await c.liveUsage(caller, report)).toEqual({ ok: true, traced: false });
    expect((await c.liveUsage(scope, { ...report, sessionId: 'unknown' })).traced).toBe(false);
    c.end(scope, { sessionId: session.sessionId });
    expect((await c.liveUsage(scope, report)).traced).toBe(false);
    expect(recordLiveUsage).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    [],
    {},
    { ...report, sessionId: '' },
    { ...report, seconds: -1 },
    { ...report, seconds: 7201 },
    { ...report, seconds: Infinity },
    { ...report, seconds: NaN },
    { ...report, seconds: '900' },
    { ...report, final: 'true' },
  ])('refuses a malformed usage body: %j', async (body) => {
    const { c, recordLiveUsage } = await build();
    await expect(c.liveUsage(scope, body as never)).rejects.toThrow(BadRequestException);
    expect(recordLiveUsage).not.toHaveBeenCalled();
  });

  it('acknowledges only after the trace write finishes, and returns a retryable error if it fails', async () => {
    const { c, waitForLiveUsage } = await build();
    let finish!: () => void;
    waitForLiveUsage.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    let acknowledged = false;
    const pending = c.liveUsage(scope, report).then(() => {
      acknowledged = true;
    });
    await Promise.resolve();
    expect(acknowledged).toBe(false);
    finish();
    await pending;
    expect(acknowledged).toBe(true);
    waitForLiveUsage.mockRejectedValueOnce(new Error('LangSmith unavailable'));
    await expect(c.liveUsage(scope, report)).rejects.toMatchObject({ status: 503 });
  });
});
