import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeTurnReport } from '@nudge/shared';
import { endSession, reportLiveUsage, reportTurn } from './realtime-api';
import { log } from '../log';

const scope = vi.hoisted(() => ({ entity: '1004' }));
vi.mock('../api', () => ({ voiceHeaders: (token: string) => ({ authorization: token, 'x-nudge-entity': scope.entity }) }));
const turn = { sessionId: 'session', turnId: 'turn', exchangeId: 'exchange', heard: 'private words' } as RealtimeTurnReport;
const fetcher = vi.fn();
const ack = () => new Response(JSON.stringify({ ok: true, traced: true }), { status: 200 });

beforeEach(() => {
  vi.useFakeTimers();
  fetcher.mockReset();
  scope.entity = '1004';
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Realtime usage delivery', () => {
  it('retries the final session manifest with its original scope', async () => {
    fetcher.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(ack());
    endSession(
      'token',
      'session',
      'usage_final',
      { authorization: 'original' },
      { turnIds: ['turn'], transcriptionIds: ['asr'], final: true },
    );
    await vi.runAllTimersAsync();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][0]).toMatch(/realtime\/end$/);
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({
      usage: { turnIds: ['turn'], transcriptionIds: ['asr'], final: true },
    });
    expect(fetcher.mock.calls[1][1].headers).toEqual({ authorization: 'original' });
  });
  it('retries a lost acknowledgement and a transient HTTP failure with the same body and original signed scope', async () => {
    fetcher
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(ack());
    const pending = reportTurn('original-token', turn);
    scope.entity = 'another';
    await vi.runAllTimersAsync();
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, options] of fetcher.mock.calls) {
      expect(options.headers).toEqual({ authorization: 'original-token', 'x-nudge-entity': '1004' });
      expect(options.body).toBe(JSON.stringify(turn));
      expect(options.signal).toBeInstanceOf(AbortSignal);
    }
    expect(fetcher.mock.calls.map(([, options]) => options.keepalive)).toEqual([true, false, false]);
  });

  it('does not retry a permanent rejection and records only safe identifiers and status', async () => {
    fetcher.mockResolvedValue(new Response(null, { status: 403 }));
    await reportTurn('private-token', turn);
    expect(fetcher).toHaveBeenCalledOnce();
    const event = log.recent(1)[0];
    expect(event).toMatchObject({ level: 'error', message: 'realtime usage rejected', data: { status: 403, turnId: 'turn' } });
    expect(JSON.stringify(event)).not.toMatch(/private-token|private words/);
  });

  it('stops after three failed attempts and makes the missing usage visible in diagnostics', async () => {
    fetcher.mockResolvedValue(new Response(null, { status: 429 }));
    const pending = reportTurn('token', turn);
    await vi.runAllTimersAsync();
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(log.recent(1)[0].message).toBe('realtime usage upload failed after retries');
  });

  it('avoids the keepalive body limit for long multibyte transcripts', async () => {
    fetcher.mockResolvedValue(ack());
    await reportTurn('token', { ...turn, heard: 'あ'.repeat(20_000), said: 'あ'.repeat(20_000) });
    expect(fetcher.mock.calls[0][1].keepalive).toBe(false);
  });

  it('requires a server acknowledgement, even when the HTTP status is successful', async () => {
    fetcher.mockResolvedValueOnce(new Response('{}')).mockResolvedValueOnce(ack());
    const pending = reportTurn('token', turn);
    await vi.runAllTimersAsync();
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('warns when accepted usage cannot be traced instead of silently presenting it as logged', async () => {
    fetcher.mockResolvedValue(new Response(JSON.stringify({ ok: true, traced: false })));
    await reportTurn('token', turn);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(log.recent(1)[0].message).toBe('realtime usage accepted without a LangSmith trace');
  });
});

describe('GPT-Live usage delivery', () => {
  const usage = { sessionId: 'live-session', seconds: 90, final: true };

  it('retries network and server failures with the same cumulative snapshot and original scope', async () => {
    fetcher
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(ack());
    const pending = reportLiveUsage('original-token', usage);
    scope.entity = 'another';
    await vi.runAllTimersAsync();
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, options] of fetcher.mock.calls) {
      expect(options.body).toBe(JSON.stringify(usage));
      expect(options.headers).toEqual({ authorization: 'original-token', 'x-nudge-entity': '1004' });
    }
    expect(fetcher.mock.calls.map(([, options]) => options.keepalive)).toEqual([true, false, false]);
  });

  it('does not acknowledge an HTTP success without a saved trace', async () => {
    fetcher.mockResolvedValue(new Response(JSON.stringify({ ok: true, traced: false })));
    await expect(reportLiveUsage('token', usage)).rejects.toThrow('not saved');
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('surfaces a permanent rejection instead of retrying it', async () => {
    fetcher.mockResolvedValue(new Response(null, { status: 403 }));
    await expect(reportLiveUsage('token', usage)).rejects.toThrow('403');
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
