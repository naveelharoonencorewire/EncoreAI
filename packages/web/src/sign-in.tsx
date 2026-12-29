import { useState } from 'react';
import { PASSWORD_RESET_SENT, SIGN_IN_SUPPORT } from '@nudge/shared';
import { signIn } from './auth';
import type { Session } from './auth';
import { PolicyLinks } from './app-policy';
import { isNativeApp, openDeviceLink } from './device-actions';
import { ForgotPassword } from './forgot-password';
import { EyeIcon, EyeOffIcon } from './icons';

export function SignIn({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await signIn(username, password));
    } catch (err) {
      setError((err as Error).message);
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
          <p className="signin-line">Ask about any of your accounts, out loud or typed, and get answers from your own sales data.</p>
        </div>
        <img className="signin-robot" src="/brand/nudge-thumbs.webp" alt="" width="416" height="720" />
      </section>

      <main className="signin-side">
        <form className="signin-card" onSubmit={(e) => void submit(e)}>
          <h1>Sign in</h1>
          <PolicyLinks />
          <p className="signin-lead">Use the same details you use for Data Whispers.</p>
          {resetSent && (
            <div className="app-notice signin-reset-notice" role="status">
              <strong>Check your inbox</strong>
              <span>{PASSWORD_RESET_SENT} Check your spam folder too.</span>
            </div>
          )}
          <label htmlFor="signin-username">Email</label>
          {/* text not email, or the browser refuses to submit a username that has no at sign and the offline logins never reach the server */}
          <input
            id="signin-username"
            type="text"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <label htmlFor="signin-password">Password</label>
          <div className="signin-password">
            <input
              id="signin-password"
              type={shown ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              className="signin-reveal"
              type="button"
              aria-label={shown ? 'Hide password' : 'Show password'}
              aria-pressed={shown}
              aria-controls="signin-password"
              onClick={() => setShown((s) => !s)}
            >
              {shown ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
          {error && (
            <p className="signin-error" role="alert">
              {error}
            </p>
          )}
          <button className="signin-go" type="submit" disabled={busy || !username || !password}>
            {busy ? 'Checking...' : 'Sign in'}
          </button>
          <button
            className="signin-reset"
            type="button"
            onClick={() => {
              setResetSent(false);
              setResetOpen(true);
            }}
          >
            Forgot password?
          </button>
          <p className="signin-help">
            Need help? Email{' '}
            <a
              href={`mailto:${SIGN_IN_SUPPORT}`}
              onClick={(event) => {
                if (!isNativeApp()) return;
                event.preventDefault();
                void openDeviceLink(`mailto:${SIGN_IN_SUPPORT}`).catch(() =>
                  setError(`Could not open your email app. Contact ${SIGN_IN_SUPPORT}.`),
                );
              }}
            >
              {SIGN_IN_SUPPORT}
            </a>
            .
          </p>
        </form>
      </main>
      {resetOpen && (
        <ForgotPassword
          initialEmail={username}
          onClose={() => setResetOpen(false)}
          onSent={() => {
            setResetOpen(false);
            setResetSent(true);
          }}
        />
      )}
    </div>
  );
}
