import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { AccountSearchListing } from '@nudge/shared';
import type { Session } from './auth';
import type { DisplaySettings } from './display';
import { AccountsPanel } from './accounts-panel';
import { HistoryPanel } from './history-panel';
import { DisplaySettingsMenu } from './display-settings';
import { EntitySwitch } from './entity-switch';
import { DevEntitySwitch } from './dev-entity';
import { CloseIcon, PlusIcon, SignOutIcon } from './icons';
import { SaveMenu } from './save-menu';
import { onArrows } from './popover';
import type { ExportFormat } from './chat-export';
import { PolicyLinks } from './app-policy';
import { MicrophoneSettings } from './microphone-settings';
import type { VoiceStatus } from './realtime/voice-controller';
import { accountSearchContext } from './api';

type Tab = 'accounts' | 'history';
const TABS: readonly Tab[] = ['accounts', 'history'];

export interface SidebarProps {
  session: Session;
  open: boolean;
  // a shut drawer is slid out of view but would still take the tab key
  offscreen?: boolean;
  // an open drawer over a narrow page is a dialog, and the page behind it is made inert so the tab key stays in the drawer
  modal?: boolean;
  onClose: () => void;
  threadId: string | undefined;
  historyRefresh: number;
  display: DisplaySettings;
  voice: VoiceStatus;
  voiceEnabled?: boolean;
  onDisplay: (next: DisplaySettings) => void;
  onNew: () => void;
  onAsk: (question: string) => void;
  onViewAccount?: (account: AccountSearchListing | null) => void;
  inViewId?: string | null;
  onOpenThread: (threadId: string) => void;
  onSwitched: (next: Session, from: string, keep: () => Promise<void>) => void;
  onDevSwitch: () => void;
  onSignOut: () => void;
  onSave?: (format: ExportFormat) => void;
}

function initials(name: string): string {
  const words = name
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() || '?';
}

export function Sidebar(p: SidebarProps): JSX.Element {
  const [tab, setTab] = useState<Tab>('accounts');
  const closeRef = useRef<HTMLButtonElement>(null);
  const user = p.session.user;
  const { open, onClose } = p;

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const drawer = closeRef.current?.closest('aside') ?? null;
    closeRef.current?.focus();
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      // the drawer goes inert as it shuts, so focus left in it would fall to the page and the menu button has to take it back
      const now = document.activeElement;
      const stranded = now === null || now === document.body || Boolean(drawer?.contains(now));
      if (stranded && opener?.isConnected) opener.focus();
    };
  }, [open, onClose]);

  return (
    <>
      <div className={p.open ? 'scrim show' : 'scrim'} onClick={p.onClose} aria-hidden="true" />
      <aside
        className={p.open ? 'sidebar open' : 'sidebar'}
        aria-label="Accounts and conversations"
        inert={p.offscreen}
        role={p.modal ? 'dialog' : undefined}
        aria-modal={p.modal || undefined}
      >
        <div className="side-head">
          <img className="lockup" src="/brand/idea-datawhispers.svg" alt="IDEA Data Whispers" />
          <span className="product">Nudge</span>
          <button ref={closeRef} type="button" className="icon-button side-close" aria-label="Close" onClick={p.onClose}>
            <CloseIcon />
          </button>
        </div>

        <button type="button" className="new-chat" onClick={p.onNew}>
          <PlusIcon />
          <span>New conversation</span>
        </button>

        <div className="tabs" role="tablist" aria-label="Browse" onKeyDown={(e) => onArrows(e, '[role="tab"]', (i) => setTab(TABS[i]))}>
          <button
            type="button"
            role="tab"
            id="tab-accounts"
            aria-selected={tab === 'accounts'}
            aria-controls="side-panel"
            tabIndex={tab === 'accounts' ? 0 : -1}
            onClick={() => setTab('accounts')}
          >
            {'Accounts'}
          </button>
          <button
            type="button"
            role="tab"
            id="tab-history"
            aria-selected={tab === 'history'}
            aria-controls="side-panel"
            tabIndex={tab === 'history' ? 0 : -1}
            onClick={() => setTab('history')}
          >
            {'Conversations'}
          </button>
        </div>

        <div className="side-panel" id="side-panel" role="tabpanel" aria-labelledby={tab === 'accounts' ? 'tab-accounts' : 'tab-history'}>
          {tab === 'accounts' ? (
            <AccountsPanel
              key={`${p.session.token}|${accountSearchContext()}`}
              token={p.session.token}
              onAsk={p.onAsk}
              onView={p.onViewAccount}
              inViewId={p.inViewId}
            />
          ) : (
            <HistoryPanel
              token={p.session.token}
              current={p.threadId}
              refresh={p.historyRefresh}
              onOpen={p.onOpenThread}
              others={user.maySwitchEntity ? user.otherEntities : []}
            />
          )}
        </div>

        <div className="side-foot">
          <PolicyLinks />
          <DevEntitySwitch onSwitch={p.onDevSwitch} />
          <EntitySwitch session={p.session} onSwitched={p.onSwitched} />
          <div className="who" title={`${user.accounts} of ${user.assigned} accounts have figures behind them`}>
            <span className="who-badge" aria-hidden="true">
              {initials(user.displayName)}
            </span>
            <span className="who-text">
              <span className="who-name">{user.displayName}</span>
              {user.entity && <span className="who-entity">{user.entity.name}</span>}
            </span>
          </div>
          <div className="side-actions">
            {p.voiceEnabled && !p.offscreen && <MicrophoneSettings voice={p.voice} />}
            <DisplaySettingsMenu settings={p.display} onChange={p.onDisplay} />
            {p.onSave && <SaveMenu onSave={p.onSave} />}
            <button type="button" className="side-action" onClick={p.onSignOut}>
              <SignOutIcon />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
