import { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { MicIcon } from './icons';

interface NativePress {
  phase: 'began' | 'ended' | 'cancelled' | 'hint';
}
interface PushToTalkPlugin {
  show(bounds: { x: number; y: number; width: number; height: number; viewportWidth: number; enabled: boolean }): Promise<void>;
  hide(): Promise<void>;
  addListener(name: 'press', callback: (event: NativePress) => void): Promise<PluginListenerHandle>;
}
const NativePushToTalk = registerPlugin<PushToTalkPlugin>('PushToTalk');
let nativeOwner: symbol | undefined;
let nativeQueue: Promise<unknown> = Promise.resolve();
function nativeOperation(owner: symbol, operation: () => Promise<void>): Promise<unknown> {
  const pending = nativeQueue.catch(() => {}).then(() => (nativeOwner === owner ? operation() : undefined));
  nativeQueue = pending.catch(() => {});
  return pending;
}

export function PushToTalk({
  enabled,
  holding,
  onBegin,
  onEnd,
}: {
  enabled: boolean;
  holding: boolean;
  onBegin: () => void;
  onEnd: (cancelled: boolean) => void;
}) {
  const native = Capacitor.isNativePlatform();
  const anchor = useRef<HTMLButtonElement>(null);
  const latest = useRef({ enabled, onBegin, onEnd });
  latest.current = { enabled, onBegin, onEnd };
  const [failed, setFailed] = useState(false);
  const webHeld = useRef(false);

  useEffect(() => {
    if (!native) return;
    const owner = Symbol('push-to-talk');
    nativeOwner = owner;
    let disposed = false,
      frame = 0,
      previous = '';
    let listener: PluginListenerHandle | undefined;
    let syncing = false;
    const sync = (): void => {
      if (disposed) return;
      frame = requestAnimationFrame(sync);
      if (syncing || !anchor.current) return;
      const rect = anchor.current.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const visible =
        !document.hidden && rect.width > 0 && rect.y >= 0 && rect.bottom <= innerHeight && Boolean(top && anchor.current.contains(top));
      const bounds = {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        viewportWidth: innerWidth,
        enabled: latest.current.enabled,
      };
      const next = visible ? JSON.stringify(bounds) : 'hidden';
      if (next === previous) return;
      previous = next;
      syncing = true;
      void nativeOperation(owner, () => (visible ? NativePushToTalk.show(bounds) : NativePushToTalk.hide()))
        .catch(() => {
          if (!disposed) setFailed(true);
        })
        .finally(() => {
          syncing = false;
        });
    };
    void NativePushToTalk.addListener('press', ({ phase }) => {
      if (disposed || nativeOwner !== owner) return;
      if (phase === 'began') {
        if (latest.current.enabled) latest.current.onBegin();
      } else if (phase === 'hint') {
        window.dispatchEvent(
          new CustomEvent('nudge:notice', {
            detail: 'Hold the microphone until you feel the feedback, then speak. Release to send; slide outside to cancel.',
          }),
        );
      } else latest.current.onEnd(phase === 'cancelled');
    })
      .then((handle) => {
        if (disposed) {
          void handle.remove();
          return;
        }
        listener = handle;
        sync();
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      latest.current.onEnd(true);
      void listener?.remove();
      void nativeOperation(owner, async () => {
        await NativePushToTalk.hide();
        if (nativeOwner === owner) nativeOwner = undefined;
      }).catch(() => {});
    };
  }, [native]);

  const release = (cancelled: boolean): void => {
    if (!webHeld.current) return;
    webHeld.current = false;
    latest.current.onEnd(cancelled);
  };
  useEffect(() => {
    const cancel = (): void => release(true);
    const visibility = (): void => {
      if (document.hidden) cancel();
    };
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancel();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`mic push-to-talk${holding ? ' holding' : ''}`}
        disabled={!enabled || failed}
        aria-label="Hold to talk; release to send"
        aria-pressed={holding}
        aria-hidden={native || undefined}
        tabIndex={native ? -1 : 0}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={
          native
            ? undefined
            : (e) => {
                if (!enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                webHeld.current = true;
                onBegin();
              }
        }
        onPointerUp={native ? undefined : () => release(false)}
        onPointerCancel={native ? undefined : () => release(true)}
        onLostPointerCapture={native ? undefined : () => release(true)}
        onPointerMove={
          native
            ? undefined
            : (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) release(true);
              }
        }
        onKeyDown={
          native
            ? undefined
            : (e) => {
                if (!e.repeat && enabled && [' ', 'Enter'].includes(e.key)) {
                  e.preventDefault();
                  webHeld.current = true;
                  onBegin();
                }
                if (e.key === 'Escape') release(true);
              }
        }
        onKeyUp={
          native
            ? undefined
            : (e) => {
                if ([' ', 'Enter'].includes(e.key)) {
                  e.preventDefault();
                  release(false);
                }
              }
        }
        onBlur={native ? undefined : () => release(true)}
      >
        <MicIcon size={22} />
      </button>
      {failed && <span role="alert">Hold to talk is unavailable. Stop voice and choose Hands-free in Microphone settings.</span>}
    </>
  );
}
