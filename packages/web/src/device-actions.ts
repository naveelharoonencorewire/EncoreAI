import { Capacitor } from '@capacitor/core';
import { Clipboard } from '@capacitor/clipboard';
import { Browser } from '@capacitor/browser';
import { AppLauncher } from '@capacitor/app-launcher';

export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

export async function copyText(text: string): Promise<void> {
  if (isNativeApp()) await Clipboard.write({ string: text });
  else if (navigator.clipboard) await navigator.clipboard.writeText(text);
  else throw new Error('Copy is unavailable. Please select and copy the answer.');
}

export async function openDeviceLink(url: string): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol === 'mailto:') {
    const result = await AppLauncher.openUrl({ url });
    if (!result.completed) throw new Error('No email app is available.');
  } else if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
    await Browser.open({ url });
  } else {
    throw new Error('This link cannot be opened.');
  }
}
