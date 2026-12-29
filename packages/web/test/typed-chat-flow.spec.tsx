// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AnswerChart, MessageResponse, Thread } from '@nudge/shared';
import App from '../src/App';
import { getSuggestions, getThread, listAccounts, sendStreamMessage, stopMessage, suggestAccounts } from '../src/api';
import { resumeSession, storedToken } from '../src/auth';
import type { SidebarProps } from '../src/sidebar';
import { installMobileLifecycle } from '../src/mobile-lifecycle';
import { reloadForUpdate, useUpdateReady } from '../src/update';
import { saveUpdateState, takeUpdateState } from '../src/update-state';
import { sessionRefused } from '../src/session-expiry';
import { downloadConversation } from '../src/chat-export';
import type { VoiceController } from '../src/realtime/voice-controller';

const realtime = vi.hoisted(() => ({
  callbacks: null as ConstructorParameters<typeof VoiceController>[1] | null,
  start: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('../src/realtime/voice-controller', () => ({
  VoiceController: class {
    constructor(_token: string, callbacks: ConstructorParameters<typeof VoiceController>[1]) {
      realtime.callbacks = callbacks;
    }
    start = realtime.start;
    stop = realtime.stop;
  },
}));

vi.mock('../src/api', () => ({
  getSuggestions: vi.fn(),
  getThread: vi.fn(),
  getVoiceLab: vi.fn(async () => null),
  listAccounts: vi.fn(),
  sendStreamMessage: vi.fn(),
  stopMessage: vi.fn(),
  suggestAccounts: vi.fn(),
}));
vi.mock('../src/auth', async (original) => ({
  ...(await original<typeof import('../src/auth')>()),
  storedToken: vi.fn(),
  resumeSession: vi.fn(),
}));
vi.mock('../src/sidebar', () => ({
  Sidebar: (p: SidebarProps) => <button onClick={() => p.onOpenThread('saved')}>Open saved chat</button>,
}));
vi.mock('../src/mobile-lifecycle', () => ({ installMobileLifecycle: vi.fn(() => () => {}) }));
vi.mock('../src/update', () => ({ reloadForUpdate: vi.fn(), useUpdateReady: vi.fn(() => false) }));
vi.mock('../src/update-state', () => ({ saveUpdateState: vi.fn(async () => true), takeUpdateState: vi.fn(async () => null) }));
vi.mock('../src/chat-export', async (original) => ({
  ...(await original<typeof import('../src/chat-export')>()),
  downloadConversation: vi.fn(async () => 'downloaded'),
}));

const chart: AnswerChart = {
  kind: 'line',
  title: 'Account A sales',
  measure: 'Sales',
  unit: 'money',
  period: 'January to February 2026',
  source: 'Ledger',
  asOf: '2026-03-01',
  partial: false,
  points: [
    { label: 'January 2026', value: 0, display: '$0' },
    { label: 'February 2026', value: 100, display: '$100' },
  ],
};

vi.mock('../src/realtime/speech', () => ({ cancelSpeech: vi.fn() }));

const response = (text: string, user = 'user-1'): MessageResponse => ({
  threadId: 'saved',
  userMessageId: user,
  messageId: user + '-answer',
  outcome: 'answered',
  answer: { written: text, spoken: text, factualClaims: [], suggestedTalkingPoints: [] },
  clarificationQuestion: null,
  clarificationOptions: [],
  dataAsOf: null,
  spans: [],
  correlationId: 'correlation',
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useUpdateReady).mockReturnValue(false);
  vi.mocked(saveUpdateState).mockResolvedValue(true);
  vi.mocked(takeUpdateState).mockResolvedValue(null);
  // each test is a fresh tab, since the app reopens the conversation a test before it left open
  sessionStorage.clear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q: string) => ({ matches: q.includes('reduced-motion'), addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(storedToken).mockResolvedValue('token');
  vi.mocked(resumeSession).mockResolvedValue({
    token: 'token',
    user: {
      displayName: 'Dana',
      accounts: 3,
      assigned: 3,
      categories: [],
      entity: null,
      otherEntities: [],
      maySwitchEntity: false,
    },
  });
  vi.mocked(listAccounts).mockResolvedValue([]);
  vi.mocked(getSuggestions).mockResolvedValue(null);
  vi.mocked(suggestAccounts).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const send = (text: string) => {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send', exact: true }));
};

describe('typed chat integration', () => {
  it('sends the rep to sign in when a request is refused for the token, and says why', async () => {
    vi.mocked(sendStreamMessage).mockImplementationOnce(async () => {
      sessionRefused('token');
      throw new Error('Your session has expired. Please sign in again.');
    });
    render(<App />);
    await screen.findByRole('combobox');
    send('Brief my account');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(screen.getByRole('status').textContent).toContain('Your session has expired. Please sign in again.');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('stops live voice when the active session is refused', async () => {
    const session = (await vi.mocked(resumeSession).getMockImplementation()!('token'))!;
    if (typeof session !== 'object') throw new Error('Expected signed-in fixture');
    vi.mocked(resumeSession).mockResolvedValueOnce({ ...session, user: { ...session.user, voiceEnabled: true } });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start a voice session' }));
    expect(realtime.start).toHaveBeenCalledOnce();
    act(() => sessionRefused('token'));
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(realtime.stop).toHaveBeenCalledWith('session_ended');
  });

  it('keeps the session when a refusal is for a token no longer on screen', async () => {
    vi.mocked(sendStreamMessage).mockImplementationOnce(async () => {
      sessionRefused('an older token');
      return response('Still signed in');
    });
    render(<App />);
    await screen.findByRole('combobox');
    send('Brief my account');
    await screen.findByText('Still signed in');
    expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull();
  });

  it('enables QA voice, displays a voice chart, and waits for voice to finish before updating', async () => {
    const session = (await vi.mocked(resumeSession).getMockImplementation()!('token'))!;
    if (typeof session !== 'object') throw new Error('Expected signed-in fixture');
    vi.mocked(resumeSession).mockResolvedValueOnce({ ...session, user: { ...session.user, voiceEnabled: true } });
    const listeningHint = 'Listening - speak, or type and press Say';
    const startVoice = () => {
      realtime.callbacks!.onStatus({ state: 'requesting_permission', hint: 'Asking for the microphone...', mode: null });
      realtime.callbacks!.onStatus({ state: 'listening', hint: listeningHint, mode: 'fake' });
    };
    realtime.start.mockImplementationOnce(startVoice).mockImplementationOnce(startVoice);
    const view = render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start a voice session' }));
    expect(realtime.start).toHaveBeenCalledOnce();
    expect(within(screen.getByRole('status')).getByText(listeningHint)).toBeTruthy();
    expect(screen.queryByText('Listening', { exact: true })).toBeNull();
    act(() => realtime.callbacks!.onPartial('Visualize that'));
    expect(screen.getByText('Visualize that')).toBeTruthy();
    act(() => realtime.callbacks!.onPartial(''));
    expect(screen.queryByText('Visualize that')).toBeNull();
    act(() => {
      realtime.callbacks!.onThread?.('voice-thread');
      realtime.callbacks!.onLine({ role: 'user', text: 'Visualize that for me' });
      realtime.callbacks!.onLine({ role: 'assistant', text: 'Here is the chart.', chart, correlationId: 'voice-answer' });
    });
    expect(screen.getByRole('img', { name: chart.title })).toBeTruthy();
    expect(screen.getByText('Listening', { exact: true })).toBeTruthy();
    act(() => realtime.callbacks!.onStatus({ state: 'idle', hint: 'Voice off', mode: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a voice session' }));
    expect(screen.queryByText('Listening', { exact: true })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy', exact: true })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(read aloud|helpful|not helpful)$/i })).toBeNull();
    expect(sendStreamMessage).not.toHaveBeenCalled();
    vi.mocked(useUpdateReady).mockReturnValue(true);
    view.rerender(<App />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(reloadForUpdate).not.toHaveBeenCalled();
    act(() => realtime.callbacks!.onStatus({ state: 'idle', hint: 'Voice off', mode: null }));
    await waitFor(() => expect(reloadForUpdate).toHaveBeenCalled());
  });

  it('shows the editable calendar card from a GPT Live answer', async () => {
    const session = (await vi.mocked(resumeSession).getMockImplementation()!('token'))!;
    if (typeof session !== 'object') throw new Error('Expected signed-in fixture');
    vi.mocked(resumeSession).mockResolvedValueOnce({ ...session, user: { ...session.user, voiceEnabled: true } });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start a voice session' }));
    act(() =>
      realtime.callbacks!.onLine({
        role: 'assistant',
        text: 'Here is your calendar draft.',
        liveKey: 'calendar-answer',
        schedule: {
          id: 'draft',
          title: 'Follow-up with Williams Collective',
          date: '2099-05-12',
          time: '10:00',
          timeZone: 'America/Toronto',
          durationMinutes: 30,
          location: '',
          description: '',
        },
      }),
    );
    const card = within(screen.getByRole('region', { name: 'Proposed calendar event' }));
    expect(card.getByText('Follow-up with Williams Collective')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Edit' }));
    act(() => realtime.callbacks!.onSaid?.('calendar-answer', 'Your follow-up is ready.'));
    expect(screen.getByText('Your follow-up is ready.')).toBeTruthy();
    expect(card.getByLabelText('Timezone')).toHaveProperty('value', 'America/Toronto');
    expect(card.getByRole('link', { name: 'Open in Outlook on the web' })).toBeTruthy();
  });

  it('reopens saved chart availability collapsed and exports the chosen answer after a later question', async () => {
    const answer = response('Saved monthly results').answer!;
    vi.mocked(getThread).mockResolvedValueOnce({
      id: 'saved',
      userId: 'dana',
      sessionId: 'session',
      title: 'Saved',
      createdAt: new Date().toISOString(),
      messages: [
        {
          id: 'original',
          role: 'assistant',
          text: answer.written,
          answer: { ...answer, availableChart: chart },
          outcome: 'answered',
          dataAsOf: chart.asOf,
          at: new Date().toISOString(),
        },
      ],
    });
    vi.mocked(sendStreamMessage).mockResolvedValueOnce(response('A later answer', 'later'));
    vi.mocked(downloadConversation).mockResolvedValue('downloaded');
    render(<App />);
    await screen.findByRole('combobox');
    fireEvent.click(screen.getByRole('button', { name: 'Open saved chat' }));
    await screen.findByText('Saved monthly results');
    expect(screen.queryByRole('img', { name: chart.title })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Visualize', exact: true }));
    send('Ask about a different account');
    await screen.findByText('A later answer');
    expect(screen.getByRole('img', { name: chart.title })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save this conversation' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Word document' }));
    await waitFor(() => expect(downloadConversation).toHaveBeenCalled());
    const kept = vi.mocked(downloadConversation).mock.calls.at(-1)![0];
    expect(kept[0]).toMatchObject({ id: 'original', availableChart: chart, visualized: true });
    expect(kept.at(-1)?.availableChart).toBeUndefined();
  });

  it('shows the answer-specific chart without requesting microphone or audio access', async () => {
    const getUserMedia = vi.fn();
    const speak = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    vi.stubGlobal('speechSynthesis', { speak, cancel: vi.fn(), getVoices: () => [], addEventListener: vi.fn() });
    const result = response('Chartable answer');
    result.answer!.availableChart = chart;
    vi.mocked(sendStreamMessage).mockResolvedValueOnce(result);
    render(<App />);
    await screen.findByRole('combobox');
    send('Show monthly sales for Account A');
    await screen.findByText('Chartable answer');
    fireEvent.click(screen.getByRole('button', { name: 'Visualize', exact: true }));
    expect(screen.getByRole('img', { name: chart.title })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /read aloud|voice|microphone|speak/i })).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
    expect(sendStreamMessage).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  it('offers a jump to the latest message while scrolled up', async () => {
    vi.mocked(sendStreamMessage).mockResolvedValue(response('Answer'));
    render(<App />);
    await screen.findByRole('combobox');
    send('Question');
    await screen.findByText('Answer');
    const main = document.getElementById('conversation')!;
    Object.defineProperties(main, {
      scrollHeight: { value: 1500 },
      clientHeight: { value: 500 },
      scrollTop: { value: 1000, writable: true },
    });
    fireEvent.scroll(main);
    // only moving up stops the view following the answer, so the rep scrolls up from the end
    main.scrollTop = 100;
    fireEvent.scroll(main);
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Scroll to bottom/ }));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'end' });
    expect(screen.queryByRole('button', { name: /Scroll to bottom/ })).toBeNull();
  });

  it.each([false, true])('expires a successful download without hiding a later error (%s)', async (laterError) => {
    vi.mocked(sendStreamMessage).mockResolvedValue(response('Answer'));
    vi.mocked(downloadConversation).mockResolvedValue('downloaded');
    const { container } = render(<App />);
    await screen.findByRole('combobox');
    send('Question');
    await screen.findByText('Answer');
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Save this conversation' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Word document' }));
    });
    expect(container.querySelector('.app-notice')?.textContent).toContain('downloading now');
    if (laterError)
      act(() => {
        window.dispatchEvent(new CustomEvent('nudge:notice', { detail: 'Connection failed' }));
      });
    await act(async () => {
      vi.advanceTimersByTime(6001);
    });
    expect(container.querySelector('.app-notice')?.textContent ?? '').toBe(laterError ? 'Connection failedDismiss' : '');
  });

  it('keeps a failed download notice visible', async () => {
    vi.mocked(sendStreamMessage).mockResolvedValue(response('Answer'));
    vi.mocked(downloadConversation).mockRejectedValueOnce(new Error('Download failed'));
    const { container } = render(<App />);
    await screen.findByRole('combobox');
    send('Question');
    await screen.findByText('Answer');
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Save this conversation' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Word document' }));
    });
    await act(async () => {
      vi.advanceTimersByTime(6001);
    });
    expect(container.querySelector('.app-notice')?.textContent).toContain('Download failed');
  });

  it('automatically updates a nonempty conversation without a Reload button', async () => {
    vi.mocked(sendStreamMessage).mockResolvedValueOnce(response('Saved answer'));
    const view = render(<App />);
    await screen.findByRole('combobox');
    send('Brief my account');
    await screen.findByText('Saved answer');
    vi.mocked(useUpdateReady).mockReturnValue(true);
    view.rerender(<App />);
    await waitFor(() => expect(reloadForUpdate).toHaveBeenCalled());
    expect(saveUpdateState).toHaveBeenCalledWith('token', '', 'saved');
    expect(sessionStorage.getItem('nudge.openThread')).toBe('saved');
    expect(screen.queryByRole('button', { name: 'Reload', exact: true })).toBeNull();
  });

  it('saves an unfinished draft before automatically updating', async () => {
    const view = render(<App />);
    await screen.findByRole('combobox');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Keep my unfinished question' } });
    vi.mocked(useUpdateReady).mockReturnValue(true);
    view.rerender(<App />);
    await waitFor(() => expect(reloadForUpdate).toHaveBeenCalled());
    expect(saveUpdateState).toHaveBeenCalledWith('token', 'Keep my unfinished question', undefined);
  });

  it('finishes the current answer before applying an update', async () => {
    let finish!: (value: MessageResponse) => void;
    vi.mocked(sendStreamMessage).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const view = render(<App />);
    await screen.findByRole('combobox');
    send('Brief my account');
    await screen.findByRole('button', { name: 'Stop answer' });
    vi.mocked(useUpdateReady).mockReturnValue(true);
    view.rerender(<App />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(reloadForUpdate).not.toHaveBeenCalled();
    await act(async () => {
      finish(response('Finished before updating'));
    });
    await screen.findByText('Finished before updating');
    await waitFor(() => expect(reloadForUpdate).toHaveBeenCalled());
  });

  it('copies the answer without exposing playback or feedback controls', async () => {
    const getUserMedia = vi.fn();
    const speak = vi.fn();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    vi.stubGlobal('speechSynthesis', { speak, cancel: vi.fn(), getVoices: () => [], addEventListener: vi.fn() });
    const user = userEvent.setup();
    vi.mocked(sendStreamMessage).mockResolvedValueOnce(response('Your account summary'));
    render(<App />);
    await screen.findByRole('combobox');
    expect(screen.queryByRole('button', { name: /voice|microphone|speak/i })).toBeNull();
    expect(screen.queryByText(/tap the mic/i)).toBeNull();
    send('Brief my account');
    await screen.findByText('Your account summary');
    await user.click(screen.getByRole('button', { name: 'Copy', exact: true }));
    expect(await navigator.clipboard.readText()).toBe('Your account summary');
    expect(await screen.findByRole('button', { name: 'Copied', exact: true })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(read aloud|helpful|not helpful)$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /voice|microphone|speak/i })).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /New conversation/i }));
    expect(screen.queryByText('Your account summary')).toBeNull();
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });
  it('retries a failed Stop save before allowing the next message through', async () => {
    vi.mocked(sendStreamMessage)
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(response('Next answer', 'user-2'));
    vi.mocked(stopMessage)
      .mockRejectedValueOnce(new Error('Save failed'))
      .mockResolvedValueOnce({ ...response(''), outcome: 'stopped' });
    render(<App />);
    await screen.findByRole('combobox');
    send('First question');
    fireEvent.click(screen.getByRole('button', { name: 'Stop answer' }));
    await screen.findByRole('button', { name: 'Try stopping again' });
    send('Next question');
    await waitFor(() => expect((screen.getByRole('combobox') as HTMLTextAreaElement).value).toBe('Next question'));
    expect(sendStreamMessage).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try stopping again' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try stopping again' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Send', exact: true }));
    await screen.findByText('Next answer');
    expect(stopMessage).toHaveBeenCalledTimes(2);
  });

  it('sends no stop when the app goes to the background, and asks for the same answer when it comes back', async () => {
    vi.mocked(sendStreamMessage)
      .mockImplementationOnce((_token, _session, _thread, _text, _id, callbacks) => {
        callbacks.onText('Shown before leaving');
        return new Promise(() => {});
      })
      .mockResolvedValueOnce(response('The whole answer, finished while the app was away'));
    render(<App />);
    await screen.findByRole('combobox');
    send('First question');
    await screen.findByText('Shown before leaving');
    const lifecycle = vi.mocked(installMobileLifecycle).mock.calls[0][0];
    act(() => lifecycle.onBackground());
    expect(stopMessage).not.toHaveBeenCalled();
    act(() => lifecycle.onForeground());
    await screen.findByText('The whole answer, finished while the app was away');
    const [asked, again] = vi.mocked(sendStreamMessage).mock.calls;
    expect(again[4]).toBe(asked[4]);
    expect(again[3]).toBe('First question');
    expect(screen.getAllByText('First question')).toHaveLength(1);
    expect(screen.queryByText('Stopped')).toBeNull();
    expect(stopMessage).not.toHaveBeenCalled();
  });

  it('keeps only visible stopped text, frees the composer, waits for persistence, and ignores a late completion', async () => {
    let finishOld!: (r: MessageResponse) => void;
    let finishStop!: (r: MessageResponse) => void;
    vi.mocked(sendStreamMessage)
      .mockImplementationOnce((_token, _session, _thread, _text, _id, callbacks) => {
        callbacks.onText('Visible partial');
        return new Promise((resolve) => {
          finishOld = resolve;
        });
      })
      .mockResolvedValueOnce(response('New answer', 'user-2'));
    vi.mocked(stopMessage).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishStop = resolve;
        }),
    );
    render(<App />);
    await screen.findByRole('combobox');
    send('First question');
    await screen.findByText('Visible partial');
    fireEvent.click(screen.getByRole('button', { name: 'Stop answer' }));
    expect(screen.getByText('Stopped')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop answer' })).toBeNull();
    expect(vi.mocked(stopMessage).mock.calls[0][2]).toBe('Visible partial');
    send('Next question');
    expect(sendStreamMessage).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishStop({ ...response('Visible partial'), outcome: 'stopped' });
    });
    await screen.findByText('New answer');
    expect(vi.mocked(sendStreamMessage).mock.calls[1][2]).toBe('saved');
    await act(async () => {
      finishOld(response('Old late completion'));
    });
    expect(screen.queryByText('Old late completion')).toBeNull();
    expect(screen.getByText('Visible partial')).toBeTruthy();
  });

  it('lets the composer go when the server refuses a stop for good, and shows the conversation as saved', async () => {
    vi.mocked(sendStreamMessage)
      .mockResolvedValueOnce(response('First answer'))
      .mockImplementationOnce((_token, _session, _thread, _text, _id, callbacks) => {
        callbacks.onText('Partial');
        return new Promise(() => {});
      })
      .mockResolvedValueOnce(response('Next answer', 'user-3'));
    vi.mocked(stopMessage).mockRejectedValueOnce(Object.assign(new Error('The stopped answer could not be saved.'), { status: 409 }));
    const line = (id: string, role: 'user' | 'assistant', text: string) => ({
      id,
      role,
      text,
      answer: null,
      outcome: role === 'assistant' ? ('answered' as const) : null,
      dataAsOf: null,
      at: new Date().toISOString(),
    });
    vi.mocked(getThread).mockResolvedValueOnce({
      id: 'saved',
      userId: 'dana',
      sessionId: 'session',
      title: 'Saved',
      createdAt: new Date().toISOString(),
      messages: [
        line('user-1', 'user', 'First question'),
        line('user-1-answer', 'assistant', 'First answer'),
        line('user-2', 'user', 'Second question'),
        line('user-2-answer', 'assistant', 'Saved in full'),
      ],
    });
    render(<App />);
    await screen.findByRole('combobox');
    send('First question');
    await screen.findByText('First answer');
    send('Second question');
    await screen.findByText('Partial');
    fireEvent.click(screen.getByRole('button', { name: 'Stop answer' }));
    await screen.findByText("This answer couldn't be saved as stopped.");
    expect(screen.queryByRole('button', { name: 'Try stopping again' })).toBeNull();
    expect(screen.getByText('Saved in full')).toBeTruthy();
    send('Third question');
    await screen.findByText('Next answer');
    expect(stopMessage).toHaveBeenCalledTimes(1);
  });

  it('shows a stopped answer as the server saved it', async () => {
    vi.mocked(sendStreamMessage).mockImplementationOnce((_token, _session, _thread, _text, _id, callbacks) => {
      callbacks.onText('Shown in full on screen');
      return new Promise(() => {});
    });
    vi.mocked(stopMessage).mockResolvedValue({ ...response('Shown in'), outcome: 'stopped' });
    render(<App />);
    await screen.findByRole('combobox');
    send('First question');
    await screen.findByText('Shown in full on screen');
    fireEvent.click(screen.getByRole('button', { name: 'Stop answer' }));
    await screen.findByText('Shown in');
    expect(screen.queryByText('Shown in full on screen')).toBeNull();
  });

  it('keeps the account picked with @ when the question is edited', async () => {
    vi.mocked(suggestAccounts).mockResolvedValue([
      { custId: 165, name: 'Williams Partners', accountNumber: 'W-2', customerType: 'Contractor' },
    ]);
    vi.mocked(sendStreamMessage).mockResolvedValueOnce(response('First answer')).mockResolvedValueOnce(response('Edited answer', 'user-2'));
    render(<App />);
    const user = userEvent.setup();
    await user.type(await screen.findByRole('combobox'), 'Brief @Wil');
    await screen.findByRole('option', { name: /Williams Partners/ });
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: 'Send', exact: true }));
    await screen.findByText('First answer');
    expect(vi.mocked(sendStreamMessage).mock.calls[0][7]).toEqual([{ custId: 165, start: 6, end: 23 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit message', exact: true }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit your latest message' }), {
      target: { value: 'Please brief Williams Partners' },
    });
    fireEvent.click(within(screen.getByRole('form', { name: 'Edit message' })).getByRole('button', { name: 'Send', exact: true }));
    await screen.findByText('Edited answer');
    expect(vi.mocked(sendStreamMessage).mock.calls[1][7]).toEqual([{ custId: 165, start: 13, end: 30 }]);
  });

  it('edits only the latest typed message, replaces its answer, and sends the edit id once', async () => {
    vi.mocked(sendStreamMessage)
      .mockResolvedValueOnce(response('First answer'))
      .mockResolvedValueOnce(response('Old second answer', 'user-2'))
      .mockResolvedValueOnce(response('Replacement answer', 'user-3'));
    render(<App />);
    await screen.findByRole('combobox');
    send('First question');
    await screen.findByText('First answer');
    send('Second question');
    await screen.findByText('Old second answer');
    expect(screen.getAllByRole('button', { name: 'Edit message', exact: true })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Edit message', exact: true }));
    expect((screen.getByRole('textbox', { name: 'Edit your latest message' }) as HTMLTextAreaElement).value).toBe('Second question');
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit your latest message' }), { target: { value: 'Edited second question' } });
    fireEvent.click(within(screen.getByRole('form', { name: 'Edit message' })).getByRole('button', { name: 'Send', exact: true }));
    await screen.findByText('Replacement answer');
    expect(screen.queryByText('Old second answer')).toBeNull();
    expect(screen.queryByText('Second question')).toBeNull();
    expect(screen.getByText('First answer')).toBeTruthy();
    expect(sendStreamMessage).toHaveBeenCalledTimes(3);
    expect(vi.mocked(sendStreamMessage).mock.calls[2][8]).toBe('user-2');
  });

  it('hides Edit while generating and on a reopened chat whose latest turn is voice', async () => {
    vi.mocked(sendStreamMessage)
      .mockResolvedValueOnce(response('First answer'))
      .mockImplementationOnce(() => new Promise(() => {}));
    render(<App />);
    await screen.findByRole('combobox');
    send('First question');
    await screen.findByText('First answer');
    send('Still running');
    expect(screen.queryByRole('button', { name: 'Edit message', exact: true })).toBeNull();
    const thread: Thread = {
      id: 'saved',
      userId: 'dana',
      sessionId: 'session',
      title: 'Saved',
      createdAt: new Date().toISOString(),
      messages: [
        {
          id: 'voice',
          role: 'user',
          via: 'voice',
          text: 'Spoken turn',
          answer: null,
          outcome: null,
          dataAsOf: null,
          at: new Date().toISOString(),
        },
      ],
    };
    vi.mocked(getThread).mockResolvedValue(thread);
    fireEvent.click(screen.getByRole('button', { name: 'Open saved chat' }));
    await waitFor(() => expect(screen.getByText('Spoken turn')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Edit message', exact: true })).toBeNull();
  });
});

describe('reopening the conversation left open in the tab', () => {
  const serverFault = () => Object.assign(new Error('Thread request failed (500)'), { status: 500 });

  it('starts a fresh conversation without an error when the server no longer has it', async () => {
    sessionStorage.setItem('nudge.openThread', 'gone');
    vi.mocked(getThread).mockResolvedValue(null);
    render(<App />);
    await screen.findByRole('combobox');
    await waitFor(() => expect(getThread).toHaveBeenCalledWith('token', 'gone'));
    await waitFor(() => expect(sessionStorage.getItem('nudge.openThread')).toBeNull());
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('starts fresh without an error when the conversation kept over an update is gone', async () => {
    vi.mocked(takeUpdateState).mockResolvedValue({ draft: 'Kept draft', threadId: 'gone' });
    vi.mocked(getThread).mockResolvedValue(null);
    render(<App />);
    await waitFor(() => expect((screen.getByRole('combobox') as HTMLTextAreaElement).value).toBe('Kept draft'));
    await waitFor(() => expect(getThread).toHaveBeenCalledWith('token', 'gone'));
    await waitFor(() => expect(sessionStorage.getItem('nudge.openThread')).toBeNull());
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it('still says so when the server fails to load it', async () => {
    sessionStorage.setItem('nudge.openThread', 'saved');
    vi.mocked(getThread).mockRejectedValue(serverFault());
    render(<App />);
    await screen.findByText('This conversation could not be loaded. Please try again.');
  });

  it('still says so when the connection fails', async () => {
    sessionStorage.setItem('nudge.openThread', 'saved');
    vi.mocked(getThread).mockRejectedValue(new TypeError('Failed to fetch'));
    render(<App />);
    await screen.findByText('This conversation could not be loaded. Check the connection and try again.');
  });

  it('still says so when a conversation picked from the history is gone', async () => {
    vi.mocked(getThread).mockResolvedValue(null);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved chat' }));
    await screen.findByText(/could not be loaded/);
  });
});
