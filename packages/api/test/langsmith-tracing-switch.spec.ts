import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { StageSpan } from '@nudge/shared';
import { LangSmithTracer, tracingSwitch } from '../src/common/langsmith.tracer';
import type { TraceEvent } from '../src/common/telemetry.service';

// LANGSMITH_TRACING=false with a key set sends nothing, since the langsmith package posts a RunTree whatever the flag says

const hits: string[] = [];
let server: Server;
let endpoint = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      hits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

afterEach(() => {
  vi.unstubAllEnvs();
  hits.length = 0;
});

function span(): StageSpan {
  return { correlationId: 'c1', stage: 'classify', durationMs: 10, status: 'ok', startedAt: 1000 };
}

function event(): TraceEvent {
  return {
    correlationId: 'c1',
    outcome: 'answered',
    spans: [span()],
    channel: 'text',
    question: 'brief me on Williams Collective',
    userId: 'u-priya',
    sessionId: 's1',
  };
}

function tracerWith(flag: string | undefined): LangSmithTracer {
  vi.stubEnv('LANGSMITH_API_KEY', 'lsv2_test_key');
  vi.stubEnv('LANGSMITH_ENDPOINT', endpoint);
  vi.stubEnv('LANGSMITH_TRACING', flag);
  return new LangSmithTracer();
}

describe('the LangSmith switch', () => {
  it.each([
    [{}, 'no key'],
    [{ LANGSMITH_API_KEY: ' ' }, 'no key'],
    [{ LANGSMITH_API_KEY: 'k' }, 'on'],
    [{ LANGSMITH_API_KEY: 'k', LANGSMITH_TRACING: '' }, 'on'],
    [{ LANGSMITH_API_KEY: 'k', LANGSMITH_TRACING: 'true' }, 'on'],
    [{ LANGSMITH_API_KEY: 'k', LANGSMITH_TRACING: 'false' }, 'switched off'],
    [{ LANGSMITH_API_KEY: 'k', LANGSMITH_TRACING: 'FALSE' }, 'switched off'],
    [{ LANGSMITH_API_KEY: 'k', LANGSMITH_TRACING: '0' }, 'switched off'],
    [{ LANGSMITH_API_KEY: 'k', LANGSMITH_TRACING: ' off ' }, 'switched off'],
  ])('reads %j as %s', (env, expected) => {
    expect(tracingSwitch(env as NodeJS.ProcessEnv)).toBe(expected);
  });

  it('sends nothing with a key set and LANGSMITH_TRACING=false', async () => {
    const tracer = tracerWith('false');
    expect(tracer.record(event())).toBeNull();
    await new Promise((r) => setTimeout(r, 1500));
    expect(hits).toEqual([]);
  });

  it('still sends with the switch on, so the server above would have seen a post', async () => {
    const tracer = tracerWith('true');
    expect(tracer.record(event())).toMatch(/^[0-9a-f-]{36}$/);
    await vi.waitFor(() => expect(hits.some((h) => h.startsWith('POST /runs'))).toBe(true), { timeout: 5000 });
  });
});
