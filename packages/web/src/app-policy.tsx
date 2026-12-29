import { useState } from 'react';
import type { ReactNode } from 'react';
import { isNativeApp, openDeviceLink } from './device-actions';
import './app-policy.css';

const CONSENT_KEY = 'nudge.ai-consent.v1';

function policyUrl(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const privacy = policyUrl(import.meta.env.VITE_PRIVACY_POLICY_URL);
const support = policyUrl(import.meta.env.VITE_SUPPORT_URL);

export function PolicyLinks() {
  const [error, setError] = useState('');
  return (
    <div className="policy-links">
      {[
        [privacy, 'Privacy policy'],
        [support, 'Support'],
      ].map(
        ([url, label]) =>
          url && (
            <a
              key={label}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                if (!isNativeApp()) return;
                event.preventDefault();
                setError('');
                void openDeviceLink(url).catch(() => setError('Could not open this page. Please try again.'));
              }}
            >
              {label}
            </a>
          ),
      )}
      {error && <p role="status">{error}</p>}
    </div>
  );
}

function hasConsent(): boolean {
  if (!isNativeApp()) return true;
  try {
    return localStorage.getItem(CONSENT_KEY) === 'accepted';
  } catch {
    return false;
  }
}

export function AppPolicy({ children }: { children: ReactNode }) {
  const [accepted, setAccepted] = useState(hasConsent);
  if (accepted) return children;
  return (
    <main className="privacy-consent">
      <section aria-labelledby="privacy-title">
        <img src="/brand/icon-192.png" alt="" width="80" height="80" />
        <h1 id="privacy-title">Before you use Nudge</h1>
        <p>Nudge is for existing Data Whispers customers. Sign in with the account provided by your company.</p>
        <p>
          Your questions and relevant conversation and sales context are sent to OpenAI to generate answers. When you start voice,
          microphone audio is also sent to OpenAI while voice is active.
        </p>
        <p>
          Data Whispers processes conversation transcripts, feedback, and service diagnostics. Read the privacy policy for details about how
          your data is handled.
        </p>
        <PolicyLinks />
        <button
          className="signin-go"
          type="button"
          onClick={() => {
            try {
              localStorage.setItem(CONSENT_KEY, 'accepted');
            } catch {
              // consent lasts for this launch when storage is unavailable
            }
            setAccepted(true);
          }}
        >
          Allow AI processing and continue
        </button>
        <p>You can leave the app without continuing. Microphone access is requested separately when you choose voice.</p>
      </section>
    </main>
  );
}
