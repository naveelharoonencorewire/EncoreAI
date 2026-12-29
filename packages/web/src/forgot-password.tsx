import { useEffect, useRef, useState } from 'react';
import { requestPasswordReset } from './auth';

export function ForgotPassword({ initialEmail, onClose, onSent }: { initialEmail: string; onClose: () => void; onSent: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await requestPasswordReset(email.trim());
      onSent();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="password-reset-dialog"
      aria-labelledby="password-reset-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <form className="signin-card" onSubmit={(event) => void submit(event)}>
        <h2 id="password-reset-title">Reset password</h2>
        <p>Enter your account’s email address, and we’ll send you instructions to reset your password.</p>
        <label htmlFor="password-reset-email">Email address</label>
        <input
          id="password-reset-email"
          type="email"
          autoComplete="email"
          autoCapitalize="none"
          autoFocus
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        {error && (
          <p className="signin-error" role="alert">
            {error}
          </p>
        )}
        <button className="signin-go" type="submit" disabled={busy}>
          {busy ? 'Sending…' : 'Send reset email'}
        </button>
        <button className="quiet" type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
      </form>
    </dialog>
  );
}
