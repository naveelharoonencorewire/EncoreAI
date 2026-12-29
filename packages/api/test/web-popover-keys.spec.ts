import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a popover that declares a menu or dialog role has to take focus and give it back, and the arrow keys have to move through a menu

const web = (p: string): string => readFileSync(resolve(__dirname, '../../web/src', p), 'utf8');
const POPOVER = pathToFileURL(resolve(__dirname, '../../web/src/popover.ts')).href;
let stepIndex: (current: number, count: number, key: string) => number | null;

describe('the arrow keys in a menu', () => {
  beforeAll(async () => {
    ({ stepIndex } = await import(POPOVER));
  });

  it('move down and up, wrapping at both ends', () => {
    expect(stepIndex(0, 3, 'ArrowDown')).toBe(1);
    expect(stepIndex(2, 3, 'ArrowDown')).toBe(0);
    expect(stepIndex(0, 3, 'ArrowUp')).toBe(2);
    expect(stepIndex(1, 3, 'ArrowUp')).toBe(0);
  });

  it('start from the top or the bottom when nothing in the menu has focus', () => {
    expect(stepIndex(-1, 3, 'ArrowDown')).toBe(0);
    expect(stepIndex(-1, 3, 'ArrowUp')).toBe(2);
  });

  it('jump to the ends with Home and End, and leave every other key alone', () => {
    expect(stepIndex(1, 3, 'Home')).toBe(0);
    expect(stepIndex(1, 3, 'End')).toBe(2);
    expect(stepIndex(1, 3, 'Enter')).toBeNull();
    expect(stepIndex(0, 0, 'ArrowDown')).toBeNull();
  });
});

describe('the arrow keys in a row of tabs or choices', () => {
  let stepAcross: (current: number, count: number, key: string) => number | null;
  beforeAll(async () => {
    ({ stepAcross } = await import(POPOVER));
  });

  it('step left and right as well as up and down, wrapping at both ends', () => {
    expect(stepAcross(0, 3, 'ArrowRight')).toBe(1);
    expect(stepAcross(0, 3, 'ArrowLeft')).toBe(2);
    expect(stepAcross(2, 3, 'ArrowDown')).toBe(0);
    expect(stepAcross(1, 3, 'End')).toBe(2);
    expect(stepAcross(1, 3, 'Tab')).toBeNull();
  });

  it('are taken by the tab list and the theme choice, with only the chosen one in the tab order', () => {
    const side = web('sidebar.tsx');
    expect(side).toMatch(/role="tablist"[^>]*onKeyDown=\{\(e\) => onArrows\(e, '\[role="tab"\]'/);
    expect(side.match(/tabIndex=\{tab === '(accounts|history)' \? 0 : -1\}/g)).toHaveLength(2);
    const display = web('display-settings.tsx');
    expect(display).toMatch(/role="radiogroup"[\s\S]{0,80}onKeyDown=\{\(e\) => onArrows\(e, '\[role="radio"\]'/);
    expect(display).toContain('tabIndex={settings.theme === th.value ? 0 : -1}');
  });
});

describe('an open drawer over a narrow page holds the focus', () => {
  it('is a modal dialog, and the page and the skip link behind it are inert', () => {
    const app = web('App.tsx');
    expect(app).toContain('modal: !wide && drawer');
    expect(app).toContain('<div className="main" inert={!wide && drawer}>');
    expect(app).toMatch(/className="skip-link"\s+href="#ask"\s+inert=\{!wide && drawer\}/);
    const side = web('sidebar.tsx');
    expect(side).toContain("role={p.modal ? 'dialog' : undefined}");
    expect(side).toContain('aria-modal={p.modal || undefined}');
  });

  it('gives the focus back to what opened it when it shuts', () => {
    expect(web('sidebar.tsx')).toMatch(/if \(stranded && opener\?\.isConnected\) opener\.focus\(\)/);
  });
});

describe('every popover with a menu or dialog role uses the focus hook', () => {
  for (const file of ['save-menu.tsx', 'sources.tsx', 'display-settings.tsx']) {
    it(file, () => {
      const src = web(file);
      expect(src).toMatch(/role="(menu|dialog)"/);
      expect(src).toContain('usePopover(open');
      expect(src).toMatch(/ref=\{trigger\}/);
      expect(src).toMatch(/ref=\{pop\}/);
    });
  }
});

describe('a conversation in progress keeps a heading and a way past the sidebar', () => {
  const app = web('App.tsx');

  it('has a heading once the greeting has gone', () => {
    expect(app).toMatch(/!empty && <h1 className="visually-hidden">/);
  });

  it('starts with a skip link to the question box, which carries that id', () => {
    expect(app).toMatch(/<div className="app">\s*<a\s+className="skip-link"\s+href="#ask"/);
    expect(web('composer.tsx')).toMatch(/<textarea\s+id="ask"/);
  });
});
