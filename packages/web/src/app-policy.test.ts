import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ enabled: true }));
vi.mock('./device-actions', () => ({ isNativeApp: () => native.enabled, openDeviceLink: vi.fn() }));
import { AppPolicy } from './app-policy';

describe('AI consent before mobile sign-in', () => {
  beforeEach(() => {
    native.enabled = true;
    vi.stubGlobal('localStorage', { getItem: vi.fn(() => null) });
  });
  const render = () => renderToStaticMarkup(createElement(AppPolicy, { children: createElement('p', null, 'Protected application') }));
  it('withholds the application until consent, including when local storage is unavailable', () => {
    expect(render()).toContain('Allow AI processing and continue');
    expect(render()).not.toContain('Protected application');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('Storage blocked');
      },
    });
    expect(render()).not.toContain('Protected application');
  });
  it('restores explicit consent and preserves the website entry flow', () => {
    vi.stubGlobal('localStorage', { getItem: () => 'accepted' });
    expect(render()).toContain('Protected application');
    native.enabled = false;
    expect(render()).toContain('Protected application');
  });
});
