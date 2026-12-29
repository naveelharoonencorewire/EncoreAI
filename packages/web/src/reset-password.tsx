import { useEffect, useState } from 'react';
import { PASSWORD_RESET_INVALID, PASSWORD_RESET_MIN_LENGTH } from '@nudge/shared';
import { checkPasswordReset, completePasswordReset } from './auth';

export function ResetPassword() {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [checking, setChecking] = useState(true);
  const [ready, setReady] = useState(false);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setError(PASSWORD_RESET_INVALID);
      setChecking(false);
      return;
    }
    const request = new AbortController();
    void checkPasswordReset(token, request.signal).then(
      () => {
        if (!request.signal.aborted) {
          setReady(true);
          setChecking(false);
        }
      },
      (error: Error) => {
        if (!request.signal.aborted) {
          setError(error.message);
          setChecking(false);
        }
      },
    );
    return () => request.abort();
  }, [token]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    if (password !== confirm) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await completePasswordReset({ token, newPassword: password, confirmPassword: confirm });
      setPassword('');
      setConfirm('');
      setDone(true);
      window.history.replaceState(null, '', '/reset-password');
    } catch (error) {
      setError((error as Error).message);
      if ((error as Error).message === PASSWORD_RESET_INVALID) setReady(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="signin">
      <section className="signin-brand">
        <img className="signin-lockup" src="/brand/idea-datawhispers.svg" alt="IDEA Data Whispers" />
        <div className="signin-pitch">
          <p className="signin-product">Nudge</p>
          <p className="signin-line">Your AI sales coach.</p>
        </div>
        <img className="signin-robot" src="/brand/nudge-thumbs.webp" alt="" width="416" height="720" />
      </section>
      <main className="signin-side">
        <section className="signin-card">
          <h1>{done ? 'Password updated' : 'Reset password'}</h1>
          {checking && <p role="status">Checking your reset link…</p>}
          {error && (
            <p className="signin-error" role="alert">
              {error}
            </p>
          )}
          {done ? (
            <div className="app-notice signin-reset-notice" role="status">
              Your password has been updated. You can now sign in to Nudge.
            </div>
          ) : (
            ready && (
              <form className="signin-card" onSubmit={(event) => void submit(event)}>
                <p className="signin-lead">Use at least {PASSWORD_RESET_MIN_LENGTH} characters.</p>
                <label htmlFor="reset-new-password">New password</label>
                <input
                  id="reset-new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={PASSWORD_RESET_MIN_LENGTH}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <label htmlFor="reset-confirm-password">Confirm password</label>
                <input
                  id="reset-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={PASSWORD_RESET_MIN_LENGTH}
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                />
                <button className="signin-go" type="submit" disabled={busy}>
                  {busy ? 'Updating…' : 'Reset password'}
                </button>
              </form>
            )
          )}
          <p className="signin-help">
            <a href="/">Return to Nudge</a>
          </p>
        </section>
      </main>
    </div>
  );
}
