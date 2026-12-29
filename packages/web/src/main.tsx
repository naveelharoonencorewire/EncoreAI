import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { AppPolicy } from './app-policy';
import { ErrorBoundary } from './error-boundary';
import { prepareWebApp, watchForUpdates } from './update';
import { ResetPassword } from './reset-password';
import '@fontsource-variable/nunito-sans';
import './styles.css';

void prepareWebApp().then((current) => {
  if (!current) return;
  watchForUpdates();
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary area="Nudge">
        {window.location.pathname.replace(/\/$/, '') === '/reset-password' ? (
          <ResetPassword />
        ) : (
          <AppPolicy>
            <App />
          </AppPolicy>
        )}
      </ErrorBoundary>
    </React.StrictMode>,
  );
});
