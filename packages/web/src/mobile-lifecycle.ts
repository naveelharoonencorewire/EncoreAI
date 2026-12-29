import { Capacitor } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Network } from '@capacitor/network';
import { StatusBar, Style } from '@capacitor/status-bar';

interface MobileCallbacks {
  onBackground: () => void;
  onForeground: () => void;
  onBack: () => boolean;
  onConnection: (connected: boolean) => void;
  onError: (message: string) => void;
}

// a native permission dialog makes iOS inactive without backgrounding it, and on Android appStateChange follows onStop so onPause is not leaving
export function installMobileLifecycle(callbacks: MobileCallbacks): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  void import('./native-files').then(({ cleanupConversationExports }) => cleanupConversationExports()).catch(() => {});
  const handles: PluginListenerHandle[] = [];
  let disposed = false;
  let background = false;
  const listen = (pending: Promise<PluginListenerHandle>): void => {
    void pending
      .then((handle) => {
        if (disposed) void handle.remove().catch(() => {});
        else handles.push(handle);
      })
      .catch(() => {
        if (!disposed) callbacks.onError('Nudge could not connect to this device’s app controls. Please restart the app.');
      });
  };
  const pause = (): void => {
    if (disposed || background) return;
    background = true;
    window.dispatchEvent(new Event('nudge:background'));
    callbacks.onBackground();
  };
  const resume = (): void => {
    if (disposed || !background) return;
    background = false;
    callbacks.onForeground();
  };
  if (Capacitor.getPlatform() === 'ios') {
    listen(App.addListener('pause', pause));
    listen(App.addListener('resume', resume));
  } else {
    listen(App.addListener('appStateChange', ({ isActive }) => (isActive ? resume() : pause())));
    listen(
      App.addListener('backButton', () => {
        if (disposed) return;
        if (!callbacks.onBack()) void App.minimizeApp().catch(() => callbacks.onError('Nudge could not leave this screen.'));
      }),
    );
  }
  listen(
    Network.addListener('networkStatusChange', ({ connected }) => {
      if (!disposed) callbacks.onConnection(connected);
    }),
  );
  void Network.getStatus()
    .then(({ connected }) => {
      if (!disposed) callbacks.onConnection(connected);
    })
    .catch(() => {
      // requests still report server and network errors themselves
    });

  document.documentElement.dataset.native = 'true';
  let statusStyle: Style | undefined;
  const updateStatusBar = (): void => {
    const dark = document.documentElement.dataset.theme === 'dark' || Boolean(document.querySelector('.signin'));
    const next = dark ? Style.Dark : Style.Light;
    if (next === statusStyle) return;
    statusStyle = next;
    void StatusBar.setStyle({ style: next }).catch(() => {});
    if (Capacitor.getPlatform() === 'android') {
      void StatusBar.setBackgroundColor({ color: dark ? '#002b4d' : '#ffffff' }).catch(() => {});
    }
  };
  const themeObserver = new MutationObserver(updateStatusBar);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'], childList: true, subtree: true });
  updateStatusBar();
  const viewport = window.visualViewport;
  const resize = (): void => {
    document.documentElement.style.setProperty('--app-height', `${viewport?.height ?? window.innerHeight}px`);
  };
  resize();
  viewport?.addEventListener('resize', resize);
  window.addEventListener('resize', resize);
  return () => {
    disposed = true;
    for (const handle of handles) void handle.remove().catch(() => {});
    viewport?.removeEventListener('resize', resize);
    window.removeEventListener('resize', resize);
    themeObserver.disconnect();
  };
}
