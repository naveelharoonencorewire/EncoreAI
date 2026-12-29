import { useEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

export function stepIndex(current: number, count: number, key: string): number | null {
  if (count === 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % count;
  if (key === 'ArrowUp') return current < 0 ? count - 1 : (current - 1 + count) % count;
  return null;
}

// tabs and a segmented choice sit in a row, so left and right step through them as up and down do
export function stepAcross(current: number, count: number, key: string): number | null {
  return stepIndex(current, count, key === 'ArrowRight' ? 'ArrowDown' : key === 'ArrowLeft' ? 'ArrowUp' : key);
}

// moves focus with the arrow keys among one group's choices and picks the one landed on, as a tab list or a radio group does
export function onArrows(
  e: { key: string; currentTarget: HTMLElement; preventDefault: () => void },
  selector: string,
  pick: (i: number) => void,
): void {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const next = stepAcross(items.indexOf(document.activeElement as HTMLElement), items.length, e.key);
  if (next === null) return;
  e.preventDefault();
  pick(next);
  items[next].focus();
}

const FIRST = '[aria-checked="true"], [role="menuitem"], button:not([disabled]), a[href]';

export function usePopover(open: boolean, close: () => void, opts: { menu: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  // read through a ref, since the caller's close is a new function on every render and would reopen the effect each time
  const shut = useRef(close);
  shut.current = close;

  useEffect(() => {
    if (!open) return;
    const button = trigger.current;
    pop.current?.querySelector<HTMLElement>(FIRST)?.focus();
    const away = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) shut.current();
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      const inside = Boolean(box.current?.contains(document.activeElement));
      // one escape shuts only the innermost layer, so the drawer around a popover leaves this one alone
      e.preventDefault();
      shut.current();
      if (inside) button?.focus();
    };
    document.addEventListener('mousedown', away);
    // in the capture phase, so it runs before the drawer's own listener, which was added first
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key, true);
      // a choice made inside shuts the popover and removes what had focus, so focus goes back to the button, since the page would lose it
      if (document.activeElement === null || document.activeElement === document.body) button?.focus();
    };
  }, [open]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    if (!opts.menu) return;
    if (e.key === 'Tab') {
      // from the button, so the tab goes on to whatever follows it and skips an item about to be removed
      trigger.current?.focus();
      shut.current();
      return;
    }
    const items = Array.from(pop.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = stepIndex(items.indexOf(document.activeElement as HTMLElement), items.length, e.key);
    if (at === null) return;
    e.preventDefault();
    items[at]?.focus();
  };

  return { box, trigger, pop, onKeyDown };
}
