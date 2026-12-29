import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const state = vi.hoisted(() => ({
  platform: 'ios',
  handlers: new Map<string, (value?: unknown) => void>(),
  remove: vi.fn(async () => {}),
  minimize: vi.fn(async () => {}),
  dispatch: vi.fn(),
}));

vi.mock('../../web/node_modules/@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => state.platform },
}));
vi.mock('../../web/node_modules/@capacitor/app', () => ({
  App: {
    addListener: async (name: string, listener: (value?: unknown) => void) => {
      state.handlers.set(name, listener);
      return { remove: state.remove };
    },
    minimizeApp: state.minimize,
  },
}));
vi.mock('../../web/node_modules/@capacitor/network', () => ({
  Network: {
    addListener: async (name: string, listener: (value?: unknown) => void) => {
      state.handlers.set(name, listener);
      return { remove: state.remove };
    },
    getStatus: async () => ({ connected: true }),
  },
}));
vi.mock('../../web/node_modules/@capacitor/status-bar', () => ({
  Style: { Dark: 'DARK', Light: 'LIGHT' },
  StatusBar: { setStyle: async () => {}, setBackgroundColor: async () => {} },
}));
vi.mock('../../web/src/native-files', () => ({ cleanupConversationExports: async () => {} }));

const MODULE = pathToFileURL(resolve(__dirname, '../../web/src/mobile-lifecycle.ts')).href;
const callbacks = () => ({
  onBackground: vi.fn(),
  onForeground: vi.fn(),
  onBack: vi.fn(() => true),
  onConnection: vi.fn(),
  onError: vi.fn(),
});

describe('native app lifecycle', () => {
  beforeEach(() => {
    state.handlers.clear();
    state.remove.mockClear();
    state.minimize.mockClear();
    vi.stubGlobal('document', { documentElement: { dataset: {}, style: { setProperty: vi.fn() } }, querySelector: () => null });
    vi.stubGlobal('window', { innerHeight: 800, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: state.dispatch });
    vi.stubGlobal(
      'MutationObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('does not treat the iOS microphone permission dialog as backgrounding', async () => {
    state.platform = 'ios';
    const { installMobileLifecycle } = await import(MODULE);
    const cb = callbacks();
    const dispose = installMobileLifecycle(cb);
    expect(state.handlers.has('appStateChange')).toBe(false);
    expect(cb.onBackground).not.toHaveBeenCalled();
    state.handlers.get('pause')?.();
    state.handlers.get('pause')?.();
    state.handlers.get('resume')?.();
    state.handlers.get('resume')?.();
    expect(cb.onBackground).toHaveBeenCalledTimes(1);
    expect(state.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'nudge:background' }));
    expect(cb.onForeground).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('waits for Android onStop instead of onPause, then revalidates once on return', async () => {
    state.platform = 'android';
    const { installMobileLifecycle } = await import(MODULE);
    const cb = callbacks();
    const dispose = installMobileLifecycle(cb);
    expect(state.handlers.has('pause')).toBe(false);
    state.handlers.get('appStateChange')?.({ isActive: false });
    state.handlers.get('appStateChange')?.({ isActive: true });
    expect(cb.onBackground).toHaveBeenCalledTimes(1);
    expect(cb.onForeground).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('consumes Back for panels before minimizing the app', async () => {
    state.platform = 'android';
    const { installMobileLifecycle } = await import(MODULE);
    const cb = callbacks();
    const dispose = installMobileLifecycle(cb);
    state.handlers.get('backButton')?.();
    expect(state.minimize).not.toHaveBeenCalled();
    cb.onBack.mockReturnValue(false);
    state.handlers.get('backButton')?.();
    expect(state.minimize).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('removes late listeners and ignores connection callbacks after unmount', async () => {
    state.platform = 'ios';
    const { installMobileLifecycle } = await import(MODULE);
    const cb = callbacks();
    const dispose = installMobileLifecycle(cb);
    dispose();
    await Promise.resolve();
    state.handlers.get('networkStatusChange')?.({ connected: false });
    expect(cb.onConnection).not.toHaveBeenCalled();
    expect(state.remove).toHaveBeenCalledTimes(3);
  });
});
