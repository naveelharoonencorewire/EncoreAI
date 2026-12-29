import { describe, it, expect, vi, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a rep who has asked the system for less motion gets the conversation jumped to its end, not slid there

const MOTION = pathToFileURL(resolve(__dirname, '../../web/src/motion.ts')).href;

afterEach(() => vi.unstubAllGlobals());

describe('how the conversation follows a new answer', () => {
  it('jumps where reduced motion is asked for', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
    const { scrollBehaviour } = await import(MOTION);
    expect(scrollBehaviour()).toBe('auto');
  });

  it('slides otherwise', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const { scrollBehaviour } = await import(MOTION);
    expect(scrollBehaviour()).toBe('smooth');
  });
});
