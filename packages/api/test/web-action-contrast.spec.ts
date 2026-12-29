import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// every solid fill under white text clears the 4.5 to 1 that small text needs, in both themes, including the hover steps

const CSS = readFileSync(resolve(__dirname, '../../web/src/styles.css'), 'utf8').replace(/\/\*[^]*?\*\//g, '');
const DARK = ":root[data-theme='dark']";

type Rule = { selector: string; decls: Map<string, string> };

function rules(css: string): Rule[] {
  const out: Rule[] = [];
  let depth = 0;
  let head = '';
  let body = '';
  for (const ch of css) {
    // an at-rule's own braces are dropped, so the rules inside a media query read as top level ones
    if (ch === '{') {
      if (head.trim().startsWith('@')) head = '';
      else depth++;
      body = '';
      continue;
    }
    if (ch === '}') {
      if (depth === 0) continue;
      depth--;
      const decls = new Map<string, string>();
      for (const d of body.split(';')) {
        const i = d.indexOf(':');
        if (i > 0) decls.set(d.slice(0, i).trim(), d.slice(i + 1).trim());
      }
      for (const s of head.split(',')) out.push({ selector: s.trim().replace(/\s+/g, ' '), decls });
      head = '';
      body = '';
      continue;
    }
    if (depth === 0) head += ch;
    else body += ch;
  }
  return out;
}

const ALL = rules(CSS);

function vars(theme: 'light' | 'dark'): Map<string, string> {
  const v = new Map<string, string>();
  const themed = theme === 'light' ? [':root', ":root[data-theme='light']"] : [DARK];
  for (const r of ALL)
    if (r.selector === ':root' || themed.includes(r.selector)) for (const [k, val] of r.decls) if (k.startsWith('--')) v.set(k, val);
  return v;
}

function value(raw: string | undefined, v: Map<string, string>): string | undefined {
  let s = raw;
  for (let i = 0; s && i < 10; i++) {
    const m = /^var\((--[\w-]+)\)$/.exec(s);
    if (!m) break;
    s = v.get(m[1]);
  }
  return s && /^#[0-9a-f]{6}$/i.test(s) ? s.toLowerCase() : undefined;
}

function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
}

function ratio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// the selector a state rule styles, so a hover or dark rule that only sets a fill takes the text colour of its control
const base = (s: string) =>
  s
    .replace(`${DARK} `, '')
    .replace(/:not\([^)]*\)/g, '')
    .replace(/:(hover|focus-visible|active|disabled)/g, '');

// a class that sets only a fill, beside the class on the same element that sets its text
const BESIDE: Record<string, string> = { '.voice-end': '.voice-speak' };

function failures(theme: 'light' | 'dark'): string[] {
  const v = vars(theme);
  const bad: string[] = [];
  for (const r of ALL) {
    if (r.selector.startsWith(':root') && !r.selector.startsWith(`${DARK} `)) continue;
    if (theme === 'light' && r.selector.startsWith(`${DARK} `)) continue;
    if (r.selector.includes('::')) continue;
    const fill = value(r.decls.get('background'), v);
    if (!fill) continue;
    const own = r.decls.get('color');
    const from = [base(r.selector), BESIDE[base(r.selector)]];
    const inherited = ALL.find((o) => from.includes(o.selector) && o.decls.has('color'))?.decls.get('color');
    if (value(own ?? inherited, v) !== '#ffffff') continue;
    const got = ratio('#ffffff', fill);
    if (got < 4.5) bad.push(`${r.selector} ${fill} ${got.toFixed(2)}`);
  }
  return bad;
}

describe('white text on a filled control', () => {
  it('reads the fills it is meant to guard', () => {
    const v = vars('light');
    expect(value(ALL.find((r) => r.selector === '.signin-go')?.decls.get('background'), v)).toMatch(/^#/);
    expect(value(ALL.find((r) => r.selector === '.new-chat')?.decls.get('background'), v)).toMatch(/^#/);
    expect(value(ALL.find((r) => r.selector === `${DARK} .send`)?.decls.get('background'), vars('dark'))).toMatch(/^#/);
  });

  it('keeps the typed stop button in the send control contrast styles', () => {
    const composer = readFileSync(resolve(__dirname, '../../web/src/composer.tsx'), 'utf8');
    expect(composer).toContain('className="send stop-answer"');
  });

  it('clears 4.5 to 1 in the light theme', () => {
    expect(failures('light')).toEqual([]);
  });

  it('clears 4.5 to 1 in the dark theme', () => {
    expect(failures('dark')).toEqual([]);
  });

  it('keeps the brand orange for marks and the focus ring', () => {
    expect(vars('light').get('--action')).toBe('var(--orange)');
    expect(vars('light').get('--focus')).toBe('var(--orange)');
    expect(vars('dark').get('--focus')).toBe('var(--orange-accent)');
  });
});
