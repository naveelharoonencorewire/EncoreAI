// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PASSWORD_RESET_SENT } from '@nudge/shared';
import { SignIn } from '../src/sign-in';

vi.mock('../src/api-url', () => ({ apiUrl: (path: string) => path }));

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openReset() {
  fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
  return screen.getByRole('dialog', { name: 'Reset password' });
}

describe('forgot password on the login page', () => {
  it('prefills the login email, submits once, and stays signed out on the same login page', async () => {
    const onSignedIn = vi.fn();
    const startingUrl = window.location.href;
    render(<SignIn onSignedIn={onSignedIn} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'rep@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'keep-this-password' } });
    const dialog = openReset();
    expect((within(dialog).getByLabelText('Email address') as HTMLInputElement).value).toBe('rep@example.test');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send reset email' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'rep@example.test' }),
    });
    const confirmation = screen.getByRole('status');
    expect(within(confirmation).getByText('Check your inbox')).toBeTruthy();
    expect(confirmation.textContent).toContain(PASSWORD_RESET_SENT);
    expect(confirmation.textContent).toContain('Check your spam folder too.');
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('keep-this-password');
    expect(window.location.href).toBe(startingUrl);
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it('cancels without sending and preserves the login form', () => {
    render(<SignIn onSignedIn={vi.fn()} />);
    fireEvent.click(within(openReset()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });

  it('closes on Escape without submitting', () => {
    render(<SignIn onSignedIn={vi.fn()} />);
    fireEvent(openReset(), new Event('cancel'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a provider failure visible in the dialog and allows retry', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Please try again later.' }), { status: 503 }));
    render(<SignIn onSignedIn={vi.fn()} />);
    const dialog = openReset();
    fireEvent.change(within(dialog).getByLabelText('Email address'), { target: { value: 'rep@example.test' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send reset email' }));
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toBe('Please try again later.'));
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send reset email' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('requires a valid email and disables resubmission while sending', async () => {
    let finish!: (response: Response) => void;
    vi.mocked(fetch).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    render(<SignIn onSignedIn={vi.fn()} />);
    const dialog = openReset();
    const email = within(dialog).getByLabelText('Email address') as HTMLInputElement;
    expect(email.checkValidity()).toBe(false);
    fireEvent.change(email, { target: { value: 'bad-email' } });
    expect(email.checkValidity()).toBe(false);
    fireEvent.change(email, { target: { value: 'rep@example.test' } });
    const submit = within(dialog).getByRole('button', { name: 'Send reset email' }) as HTMLButtonElement;
    fireEvent.click(submit);
    expect(submit.disabled).toBe(true);
    fireEvent.click(submit);
    expect(fetch).toHaveBeenCalledTimes(1);
    finish(new Response('{}'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
