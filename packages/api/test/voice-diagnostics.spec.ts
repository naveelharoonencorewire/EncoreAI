import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DIAGNOSTICS_MAX_LINES, turnWasSilent } from '@nudge/shared';
import { DiagnosticsLog } from '../src/common/diagnostics.log';

// tool calls answered in milliseconds with nothing spoken need the events that say why logged above debug, which production never emits

const ROOT = resolve(__dirname, '../../..');
const web = (f: string): string => readFileSync(join(ROOT, 'packages/web/src', f), 'utf8');

describe('the events that explain a silent turn are not swallowed', () => {
  const transport = web('realtime/openai-transport.ts');

  it('handles the event that says a turn began rather than ignoring it', () => {
    expect(transport).toContain("case 'response.created':");
    expect(transport).not.toMatch(/IGNORED = new Set\(\[[\s\S]*'response\.created'/);
  });

  it('handles an error event rather than letting it fall through to debug', () => {
    expect(transport).toContain("case 'error':");
    expect(transport).toContain("tlog.error('realtime error event'");
  });

  it('reports a turn where the model said nothing at error level, since that is the fault itself', () => {
    expect(turnWasSilent({ textDeltas: 0, toolCalls: [] })).toBe(true);
    expect(transport).toContain("tlog.error('the model finished a turn without speaking a word'");
  });

  // a response whose only output is a function call is silent on purpose, and counting those buried the real ones
  it('does not call a function-call turn silent', () => {
    expect(turnWasSilent({ textDeltas: 0, toolCalls: [{ callId: 'c1', name: 'GetPortfolio' }] })).toBe(false);
  });

  it('does not call a turn that spoke silent either', () => {
    expect(turnWasSilent({ textDeltas: 12, toolCalls: [] })).toBe(false);
  });

  // a turn can fail in under a tenth of a second, and the reason is only on the event
  it('carries the reason a response failed, which is the whole answer', () => {
    expect(transport).toContain('status_details?.error?.message');
    expect(transport).toContain('status_details?.error?.code');
    expect(transport).toContain("tlog.error('a turn that spoke still came back failed'");
  });

  // audio deltas arrive every few milliseconds, so logging each one would drown the file it is meant to explain
  it('counts the streaming events rather than logging one line each', () => {
    expect(transport).toContain('playing.turn.audioDeltas += 1');
    expect(transport).toContain('playing.turn.textDeltas += 1');
    expect(transport).toContain('reportTurn(report)');
  });

  it('times the first word, so a slow turn reads differently from a silent one', () => {
    expect(transport).toContain('firstAudioMs');
    expect(transport).toContain('firstTextMs');
  });
});

describe('the browser ships what it saw instead of waiting to be asked', () => {
  const logger = web('log.ts');
  const controller = web('realtime/voice-controller.ts');

  it('fills in the sink rather than leaving it a no-op', () => {
    expect(logger).not.toContain('a no-op today');
    expect(logger).toContain('this.pending.push(event)');
  });

  it('sends on a count and on a timer, or the last lines of a session would never go', () => {
    expect(logger).toContain('SHIP_BATCH');
    expect(logger).toContain('SHIP_EVERY_MS');
  });

  // the debug chatter is per frame, and a round trip for each would cost more than it tells anyone
  it('leaves the per-frame debug lines in the browser', () => {
    expect(logger).toMatch(/SHIP_FROM: LogLevel = 'info'/);
    expect(logger).toMatch(/ORDER\[event\.level\] < ORDER\[SHIP_FROM\]/);
  });

  it('flushes before standing the sender down, since the end of a session is what you want', () => {
    expect(logger).toMatch(/if \(send === null\) \{\s*\n\s*this\.flush\(\);\s*\n\s*this\.ship = null;/);
  });

  it('ships nothing at all until a session says who it is', () => {
    expect(logger).toContain('private ship: ((events: LogEvent[]) => void) | null = null');
    expect(logger).toMatch(/if \(this\.ship === null \|\| ORDER/);
  });

  it('turns shipping on when a session mints and off when it stops', () => {
    expect(controller).toContain('log.shipTo((lines) => logDiagnostics(this.token, { sessionId, lines }))');
    expect(controller).toContain('log.shipTo(null)');
  });

  // a tab closing mid-session is exactly the session worth having the lines for
  it('survives the tab being closed', () => {
    expect(web('realtime/realtime-api.ts')).toContain('keepalive: true');
  });
});

describe('what the server does with them', () => {
  it('caps what one request may write, so a loop in the page cannot fill the disk', () => {
    expect(DIAGNOSTICS_MAX_LINES).toBe(100);
    const controller = readFileSync(join(ROOT, 'packages/api/src/realtime/realtime.controller.ts'), 'utf8');
    expect(controller).toContain('.slice(0, DIAGNOSTICS_MAX_LINES)');
  });

  it('stamps who and when, since the browser clock is not the server clock', () => {
    const controller = readFileSync(join(ROOT, 'packages/api/src/realtime/realtime.controller.ts'), 'utf8');
    expect(controller).toContain('user: scope.userId');
    expect(controller).toContain('receivedAt');
  });

  it('sits behind the same guard as everything else on the voice path', () => {
    const controller = readFileSync(join(ROOT, 'packages/api/src/realtime/realtime.controller.ts'), 'utf8');
    expect(controller).toMatch(/@Post\('diagnostics'\)\s*\n\s*@UseGuards\(AuthGuard\)/);
  });

  it('writes beside the transcript and can be pointed elsewhere', () => {
    const src = readFileSync(join(ROOT, 'packages/api/src/common/diagnostics.log.ts'), 'utf8');
    expect(src).toContain('./logs/voice-diagnostics.jsonl');
    expect(src).toContain("setting('NUDGE_DIAGNOSTICS_LOG'");
  });

  it('never lets a logging failure break a reply', () => {
    const log = new DiagnosticsLog();
    expect(() => log.append([])).not.toThrow();
  });
});

describe('the log survives the container', () => {
  const runbook = readFileSync(join(ROOT, 'docs/deploying.md'), 'utf8');

  // written inside the container it is destroyed on the next recreate, and a settings change recreates it
  it('mounts the log directory on the host in every run command', () => {
    const runs = runbook.match(/docker run[\s\S]*?nudge:\S+/g) ?? [];
    expect(runs.length).toBeGreaterThanOrEqual(4);
    for (const run of runs) expect(run).toContain('-v ~/nudge-logs:/app/logs');
  });

  it('says why the mount is there and why the ownership matters', () => {
    expect(runbook).toContain('lost the next time it is recreated');
    expect(runbook).toContain('chown 1000:1000');
  });
});

// an errored session is not a live one, so starting again can open a second connection on the same microphone and every word goes twice
describe('a session cannot be started twice over', () => {
  const controller = web('realtime/voice-controller.ts');

  it('tears the old connection down before starting a new one', () => {
    expect(controller).toMatch(
      /vlog\.info\('start requested'\);\s*\n\s*\/\/[^\n]*\n(\s*if \(this\.openai\) vlog\.warn\([^\n]*\n)?\s*this\.tearDown\(\);/,
    );
  });

  it('uses the same teardown when stopping, so the two cannot drift apart', () => {
    expect(controller).toMatch(/stop\(reason = 'user_stopped'\): void \{\s*\n\s*this\.tearDown\(reason\);/);
  });

  it('says so in the log when it finds one still open', () => {
    expect(controller).toContain('which would have transcribed every word twice');
  });
});

describe('a cancel that lost a race is not an error a rep should see', () => {
  const transport = web('realtime/openai-transport.ts');

  // it puts the session into an error state, which leads to it being started again on top of itself
  it('keeps the benign cancel out of the user-facing error path', () => {
    expect(transport).toContain('Cancellation failed: no active response found');
    expect(transport).toMatch(/if \(!BENIGN\.test\(message\)\) a\.onError\(message\)/);
  });

  it('still writes it to the log, since it is worth seeing even when it is harmless', () => {
    expect(transport).toContain("tlog.error('realtime error event'");
  });
});
