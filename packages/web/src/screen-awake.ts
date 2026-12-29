import { Capacitor } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';

interface ScreenLock {
  released: boolean;
  release(): Promise<void>;
}

interface WakeLockApi {
  request(type: 'screen'): Promise<ScreenLock>;
}

// a screen that times out mid-reply ends the voice session with it, and every refusal is swallowed since voice works without the lock
export function keepScreenAwake(): () => void {
  const api = typeof navigator !== 'undefined' ? (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock : undefined;
  const native = Capacitor.isNativePlatform();
  let held: ScreenLock | null = null;
  let asking = false;
  let done = false;

  const ask = (): void => {
    if (!api || done || asking || document.visibilityState !== 'visible' || (held && !held.released)) return;
    asking = true;
    api
      .request('screen')
      .then((lock) => {
        if (done) void lock.release().catch(() => {});
        else held = lock;
      })
      .catch(() => {})
      .finally(() => {
        asking = false;
      });
  };

  // the browser lets the lock go whenever the page is hidden, so it is asked for again on the way back
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible') ask();
  };

  if (api) {
    ask();
    document.addEventListener('visibilitychange', onVisibility);
  }
  if (native) void KeepAwake.keepAwake().catch(() => {});

  return () => {
    if (done) return;
    done = true;
    if (api) document.removeEventListener('visibilitychange', onVisibility);
    if (held) void held.release().catch(() => {});
    held = null;
    if (native) void KeepAwake.allowSleep().catch(() => {});
  };
}
