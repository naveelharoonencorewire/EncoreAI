import { useEffect, useState } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';

export interface DisplaySettings {
  theme: ThemeChoice;
  // a percentage of the browser's own text size, so a rep who already set theirs larger keeps that as the starting point
  textSize: number;
}

export const TEXT_SIZES = [87.5, 100, 112.5, 125, 137.5] as const;

const KEY = 'nudge.display';
const DEFAULTS: DisplaySettings = { theme: 'system', textSize: 100 };

const THEME_COLOUR = { light: '#002b4d', dark: '#021526' } as const;

export function loadDisplay(): DisplaySettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<DisplaySettings>;
    const theme = raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'system';
    const textSize = TEXT_SIZES.includes(raw.textSize as (typeof TEXT_SIZES)[number]) ? (raw.textSize as number) : 100;
    return { theme, textSize };
  } catch {
    return DEFAULTS;
  }
}

function saveDisplay(s: DisplaySettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // a browser refusing storage still gets the change, it just does not survive a reload
  }
}

function prefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolvedTheme(theme: ThemeChoice): 'light' | 'dark' {
  return theme === 'system' ? (prefersDark() ? 'dark' : 'light') : theme;
}

export function applyDisplay(s: DisplaySettings): void {
  const root = document.documentElement;
  const theme = resolvedTheme(s.theme);
  root.dataset.theme = theme;
  root.style.fontSize = `${s.textSize}%`;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOUR[theme]);
}

export function useDisplay(): [DisplaySettings, (next: DisplaySettings) => void] {
  const [settings, setSettings] = useState<DisplaySettings>(loadDisplay);

  useEffect(() => {
    applyDisplay(settings);
    saveDisplay(settings);
    if (settings.theme !== 'system' || typeof matchMedia !== 'function') return;
    // following the device means following it live, or a phone that darkens at sunset leaves the page lit
    const query = matchMedia('(prefers-color-scheme: dark)');
    const follow = (): void => applyDisplay(settings);
    query.addEventListener('change', follow);
    return () => query.removeEventListener('change', follow);
  }, [settings]);

  return [settings, setSettings];
}

export function stepTextSize(current: number, by: 1 | -1): number {
  const at = TEXT_SIZES.indexOf(current as (typeof TEXT_SIZES)[number]);
  const next = Math.min(TEXT_SIZES.length - 1, Math.max(0, (at < 0 ? 1 : at) + by));
  return TEXT_SIZES[next];
}
