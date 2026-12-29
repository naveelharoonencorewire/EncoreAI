import { describe, it, expect, vi } from 'vitest';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { HealthController } from '../src/common/health.controller';
import { TradeFigureMonitor } from '../src/common/trade-figures.monitor';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

// every held state and every readiness probe costs the server, so neither grows without bound

describe('conversation state held in memory', () => {
  it('lets go of a state left idle, and keeps one in use', () => {
    const store = new ConversationStateStore();
    let now = 0;
    store.now = () => now;
    const dana = scopeFromToken('dana');
    store.getOrCreate('idle', dana);
    store.getOrCreate('busy', dana);
    now = store.idleMs - 1;
    store.getOrCreate('busy', dana);
    now = store.idleMs + 1;
    store.getOrCreate('another', dana);
    expect(store.has('idle', dana)).toBe(false);
    expect(store.has('busy', dana)).toBe(true);
  });

  it('holds no more than its limit, letting go of the least recently used first', () => {
    const store = new ConversationStateStore();
    store.maxStates = 3;
    const dana = scopeFromToken('dana');
    for (const id of ['a', 'b', 'c']) store.getOrCreate(id, dana);
    store.getOrCreate('a', dana);
    store.getOrCreate('d', dana);
    expect(['a', 'b', 'c', 'd'].filter((id) => store.has(id, dana))).toEqual(['a', 'c', 'd']);
  });
});

describe('the public readiness probe', () => {
  it('reaches the database once for a burst of probes', async () => {
    const data = new MockDataProvider();
    const ping = vi.spyOn(data, 'ping');
    const c = new HealthController(data, new GroundingMonitor(), new TradeFigureMonitor(false));
    await Promise.all(Array.from({ length: 50 }, () => c.ready()));
    await c.ready();
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it('checks again once the answer is a few seconds old', async () => {
    const data = new MockDataProvider();
    const ping = vi.spyOn(data, 'ping');
    const c = new HealthController(data, new GroundingMonitor(), new TradeFigureMonitor(false));
    let now = 0;
    c.now = () => now;
    await c.ready();
    now += 60_000;
    await c.ready();
    expect(ping).toHaveBeenCalledTimes(2);
  });
});
