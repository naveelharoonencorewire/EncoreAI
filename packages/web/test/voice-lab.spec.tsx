// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { VOICE_LAB_TONES, VOICE_LAB_VOICES, VOICE_TONE, voiceLabDefaults } from '@nudge/shared';
import type { VoiceLabConfig } from '@nudge/shared';

const native = vi.hoisted(() => ({ on: false }));
vi.mock('../src/device-actions', () => ({ isNativeApp: () => native.on, openDeviceLink: vi.fn() }));

import { VoiceLab, voiceLabOffered } from '../src/voice-lab';

const config: VoiceLabConfig = {
  enabled: true,
  model: 'gpt-realtime-2.1',
  voices: [...VOICE_LAB_VOICES],
  defaults: voiceLabDefaults('echo', 1.15),
  dailyCap: 100,
  left: 42,
};

const writeText = vi.fn(async () => {});

beforeEach(() => {
  native.on = false;
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  writeText.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('where the voice tests page is offered', () => {
  it('in the browser whenever the server says so, never in the phone apps', () => {
    expect(voiceLabOffered()).toBe(true);
    native.on = true;
    expect(voiceLabOffered()).toBe(false);
  });
});

describe('presets and fill chips', () => {
  it('a preset sets the voice, the speed and how it should sound, and Nudge now puts them back', () => {
    render(<VoiceLab token="t" config={config} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Nudge now' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Brisker' }));
    expect(screen.getByRole('radio', { name: 'cedar' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('1.25')).toBeTruthy();
    expect((screen.getByLabelText('How it should sound') as HTMLTextAreaElement).value).toMatch(/^Brisk/);
    expect(screen.getByRole('button', { name: 'Brisker' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Nudge now' }));
    expect(screen.getByRole('radio', { name: /echo/ }).getAttribute('aria-checked')).toBe('true');
    expect((screen.getByLabelText('How it should sound') as HTMLTextAreaElement).value).toBe(VOICE_TONE);
  });

  it('a chip fills its box, and the box stays editable', () => {
    render(<VoiceLab token="t" config={config} onClose={() => {}} />);
    const tone = screen.getByLabelText('How it should sound') as HTMLTextAreaElement;
    const tones = screen.getByRole('group', { name: 'Fill how it should sound' });
    fireEvent.click(within(tones).getByRole('button', { name: 'Confident coach' }));
    expect(tone.value).toBe(VOICE_LAB_TONES.find((f) => f.label === 'Confident coach')?.text);
    fireEvent.change(tone, { target: { value: `${tone.value} Slow down on the figures.` } });
    expect(tone.value).toMatch(/Slow down on the figures\.$/);
    expect(within(tones).getByRole('button', { name: 'Confident coach' }).getAttribute('aria-pressed')).toBe('false');

    const line = screen.getByLabelText('What it says') as HTMLTextAreaElement;
    fireEvent.click(within(screen.getByRole('group', { name: 'Fill what it says' })).getByRole('button', { name: 'Account not found' }));
    expect(line.value).toMatch(/^I can't find Lakeside Fabrication/);

    const opening = screen.getByLabelText('How it opens the chat') as HTMLTextAreaElement;
    const openings = screen.getByRole('group', { name: 'Fill how it opens the chat' });
    expect(
      within(openings)
        .getByRole('button', { name: /The usual opening/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(within(openings).getByRole('button', { name: 'Wait for me' }));
    expect(opening.value).toBe('');
  });

  it('says what Nudge uses now beside each setting', () => {
    render(<VoiceLab token="t" config={config} onClose={() => {}} />);
    expect(screen.getByText('Nudge now: 1.15')).toBeTruthy();
    expect(screen.getByText('Nudge now: 650 ms')).toBeTruthy();
    expect(screen.getByText('Nudge now: 0.65')).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Headset or phone/ }).textContent).toMatch(/now$/);
  });
});

describe('the voice tests page', () => {
  it('starts from how Nudge sounds now and says what is left today', () => {
    render(<VoiceLab token="t" config={config} onClose={() => {}} />);
    expect(screen.getByRole('radio', { name: /echo/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/42 of 100 tests/)).toBeTruthy();
  });

  it('copies the chosen settings as JSON', async () => {
    render(<VoiceLab token="t" config={config} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('radio', { name: 'marin' }));
    fireEvent.change(screen.getByRole('slider', { name: /Speed/ }), { target: { value: '1.3' } });
    fireEvent.change(screen.getByLabelText('How it should sound'), { target: { value: 'Warm and upbeat.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy settings' }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const copied = JSON.parse(String((writeText.mock.calls[0] as unknown[])[0])) as Record<string, unknown>;
    expect(copied).toMatchObject({ voice: 'marin', speed: 1.3, tone: 'Warm and upbeat.' });
    expect(copied.box).toEqual({ NUDGE_REALTIME_VOICE: 'marin', NUDGE_VOICE_SPEED: '1.3' });
  });

  it('loads settings someone pasted', () => {
    render(<VoiceLab token="t" config={config} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Paste settings'), {
      target: { value: JSON.stringify({ voice: 'cedar', pause: 900 }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Load settings' }));
    expect(screen.getByRole('radio', { name: 'cedar' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('900 ms')).toBeTruthy();
  });

  it("says so when the day's tests are used up", async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ message: "That's the 100 voice tests for today on this login." }), { status: 429 }),
    );
    render(<VoiceLab token="t" config={config} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(await screen.findByText(/100 voice tests for today/)).toBeTruthy();
  });
});
