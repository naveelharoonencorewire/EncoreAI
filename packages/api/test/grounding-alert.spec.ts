import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GroundingMonitor, MIN_SAMPLE, WINDOW_MS } from '../src/common/grounding.monitor';
import { HealthController } from '../src/common/health.controller';
import { MockDataProvider } from '../src/data/mock-data.provider';

function monitor(threshold = 0.05): GroundingMonitor {
  const m = new GroundingMonitor(threshold);
  m.now = () => 1_000;
  return m;
}

const feed = (m: GroundingMonitor, ok: number, bad: number): void => {
  for (let i = 0; i < ok; i += 1) m.record(true);
  for (let i = 0; i < bad; i += 1) m.record(false);
};

describe('the count of spoken figures that traced to nothing', () => {
  it('says nothing has been checked rather than reporting a clean zero', () => {
    const h = monitor().health();
    expect(h.checked).toBe(0);
    expect(h.unsupportedRate).toBeNull();
    expect(h.alerting).toBe(false);
  });

  it('counts what was checked and what failed', () => {
    const m = monitor();
    feed(m, 8, 2);
    const h = m.health();
    expect(h.checked).toBe(10);
    expect(h.unsupported).toBe(2);
    expect(h.unsupportedRate).toBeCloseTo(0.2);
  });

  // one failure in one check is a rate of 100% and means nothing at all
  it('will not raise an alert on too few samples, however bad the rate', () => {
    const m = monitor();
    feed(m, 0, MIN_SAMPLE - 1);
    expect(m.health().unsupportedRate).toBe(1);
    expect(m.health().alerting).toBe(false);
  });

  it('raises one once there is enough behind it', () => {
    const m = monitor();
    feed(m, MIN_SAMPLE, MIN_SAMPLE);
    expect(m.health().alerting).toBe(true);
  });

  it('stays quiet while the rate is under the threshold', () => {
    const m = monitor(0.5);
    feed(m, 30, 5);
    expect(m.health().alerting).toBe(false);
  });

  it('forgets what happened outside the window, so an old bad hour cannot alert forever', () => {
    const m = new GroundingMonitor();
    let clock = 1_000;
    m.now = () => clock;
    feed(m, MIN_SAMPLE, MIN_SAMPLE);
    expect(m.health().alerting).toBe(true);
    clock += WINDOW_MS + 1;
    expect(m.health().checked).toBe(0);
    expect(m.health().alerting).toBe(false);
  });

  // a restart must not look like a good afternoon
  it('keeps a lifetime count the window cannot erase', () => {
    const m = new GroundingMonitor();
    let clock = 1_000;
    m.now = () => clock;
    feed(m, 5, 5);
    clock += WINDOW_MS + 1;
    const h = m.health();
    expect(h.checked).toBe(0);
    expect(h.checkedTotal).toBe(10);
    expect(h.unsupportedTotal).toBe(5);
  });
});

describe('what the metrics route may carry', () => {
  const controller = (): HealthController => new HealthController(new MockDataProvider(), monitor());

  it('reports the counts', () => {
    const body = controller().metrics();
    expect(body.spokenFigures.checked).toBe(0);
    expect(body.commit).toBeTruthy();
  });

  // a status route can leak the list of valid logins, so this one is checked here
  it('names no rep, no account and no figure', () => {
    const source = readFileSync(join(__dirname, '..', 'src', 'common', 'health.controller.ts'), 'utf8');
    expect(source).not.toMatch(/customer|custId|userId|displayName|scope/i);
    expect(JSON.stringify(controller().metrics())).not.toMatch(/[A-Z]{4,}/);
  });
});

describe('the wiring, since a counter nothing feeds reads as a clean bill of health', () => {
  const CONTROLLER = readFileSync(join(__dirname, '..', 'src', 'realtime', 'realtime.controller.ts'), 'utf8');

  it('records every checked line where the verdict is already worked out', () => {
    expect(CONTROLLER).toContain('this.grounding.record(verdict.ok)');
  });

  // the session row is only written when the session ends, so an abandoned tab would otherwise take its failures with it
  it('records it beside the session count rather than instead of it', () => {
    expect(CONTROLLER).toContain('this.voiceSessions.spoke(');
    expect(CONTROLLER.indexOf('this.grounding.record')).toBeGreaterThan(CONTROLLER.indexOf('this.voiceSessions.spoke'));
  });
});
