// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PASSWORD_RESET_INVALID } from '@nudge/shared';
import { ResetPassword } from '../src/reset-password';

vi.mock('../src/api-url', () => ({ apiUrl: (path: string) => path }));

beforeEach(() => {
  window.history.replaceState(null, '', '/reset-password#token=private-fixture-token');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 200 })));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('setting a new password from an emailed reset link', () => {
  it.each(['six123', 'A'.repeat(160)])(
    'uses the DataWhispers login minimum without a 128-character maximum (%#. case)',
    async (password) => {
      render(<ResetPassword />);
      const input = await screen.findByLabelText<HTMLInputElement>('New password');
      const confirm = screen.getByLabelText<HTMLInputElement>('Confirm password');
      expect(input.minLength).toBe(6);
      expect(confirm.minLength).toBe(6);
      expect(input.hasAttribute('maxlength')).toBe(false);
      expect(confirm.hasAttribute('maxlength')).toBe(false);
      expect(screen.getByText('Use at least 6 characters.')).toBeTruthy();
      fireEvent.change(input, { target: { value: password } });
      fireEvent.change(confirm, { target: { value: password } });
      fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
      await screen.findByRole('heading', { name: 'Password updated' });
    },
  );

  it('validates the fragment token and submits matching new passwords without asking for the old one', async () => {
    render(<ResetPassword />);
    await screen.findByLabelText('New password');
    expect(fetch).toHaveBeenCalledWith(
      '/api/auth/reset-password/check',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ token: 'private-fixture-token' }) }),
    );
    expect(screen.queryByLabelText('Current password')).toBeNull();
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'A new password 42!' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'A new password 42!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByRole('heading', { name: 'Password updated' });
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/auth/reset-password',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token: 'private-fixture-token', newPassword: 'A new password 42!', confirmPassword: 'A new password 42!' }),
      }),
    );
    expect(screen.getByRole('status').textContent).toContain('You can now sign in');
    expect(screen.getByRole('link', { name: 'Return to Nudge' }).getAttribute('href')).toBe('/');
    expect(window.location.hash).toBe('');
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('shows an invalid-link message without sending a request when the token is missing', () => {
    window.history.replaceState(null, '', '/reset-password');
    render(<ResetPassword />);
    expect(screen.getByRole('alert').textContent).toBe(PASSWORD_RESET_INVALID);
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('does not show a password form for an expired or used link', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: PASSWORD_RESET_INVALID }), { status: 400 }));
    render(<ResetPassword />);
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toBe(PASSWORD_RESET_INVALID);
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('keeps mismatches local and permits correction', async () => {
    render(<ResetPassword />);
    await screen.findByLabelText('New password');
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'A new password 42!' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'Different password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(screen.getByRole('alert').textContent).toBe('The passwords do not match.');
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'A new password 42!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByRole('heading', { name: 'Password updated' });
  });

  it('shows a write failure without claiming the password changed, and allows retry', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response('{}'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Please try again later.' }), { status: 503 }));
    render(<ResetPassword />);
    await screen.findByLabelText('New password');
    for (const label of ['New password', 'Confirm password'])
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'A new password 42!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('alert').textContent).toBe('Please try again later.');
    expect(screen.queryByRole('heading', { name: 'Password updated' })).toBeNull();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Reset password' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByRole('heading', { name: 'Password updated' });
  });
});
