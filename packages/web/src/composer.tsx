import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { AccountMention, AccountSuggestion } from '@nudge/shared';
import { accountQuery, insertAccount, updateMentions } from './account-autocomplete';
import { suggestAccounts } from './api';
import type { VoiceStatus } from './realtime/voice-controller';
import { MicIcon, SendIcon, StopIcon } from './icons';
import { PushToTalk } from './push-to-talk';

export interface ComposerProps {
  voiceEnabled?: boolean;
  onStop?: () => void;
  input: string;
  onInput: (text: string) => void;
  busy: boolean;
  live: boolean;
  voice: VoiceStatus;
  onSend: (text: string, mentions?: AccountMention[]) => void;
  accountToken?: string;
  // the account open in the Accounts list, which a question naming none is about
  inView?: { name: string; accountNumber: string | null } | null;
  onClearInView?: () => void;
  // typed text during a voice session goes to the realtime model and skips the written pipeline
  onSay: (text: string) => void;
  onToggleVoice: () => void;
  onEndVoice: () => void;
  onInterrupt: () => void;
  onListenOnce: () => void;
  onMute: (on: boolean) => void;
  onPushBegin: () => void;
  onPushEnd: (cancelled: boolean) => void;
  centred?: boolean;
}

function Meter({ state }: { state: VoiceStatus['state'] }): JSX.Element {
  return (
    <span className="meter" data-state={state} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

export function Composer(p: ComposerProps): JSX.Element {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const pendingSelection = useRef<{ text: string; caret: number; token?: string } | null>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [draft, setDraft] = useState<{ text: string; token?: string; mentions: AccountMention[]; accounts: AccountSuggestion[] }>({
    text: '',
    mentions: [],
    accounts: [],
  });
  const [position, setPosition] = useState({ text: '', caret: 0 });
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const [highlight, setHighlight] = useState({ key: '', index: 0 });
  const [result, setResult] = useState<{ key: string; accounts: AccountSuggestion[]; failed?: boolean }>({ key: '', accounts: [] });
  const mentions = draft.text === p.input && draft.token === p.accountToken ? draft.mentions : [];
  const caret = position.text === p.input ? position.caret : p.input.length;
  const query = focused && !p.live && !p.busy && p.accountToken && mentions.length < 10 ? accountQuery(p.input, caret, mentions) : null;
  const queryText = query?.query;
  const queryKey = query ? `${p.accountToken}|${queryText}` : '';
  const locationKey = `${p.accountToken}|${p.input}|${caret}`;
  const selectionKey = `${queryKey}|${locationKey}`;
  const open = Boolean(query && dismissed !== locationKey);
  const options = open && result.key === queryKey ? result.accounts : [];
  const expanded = open;
  const active = highlight.key === selectionKey ? Math.min(highlight.index, Math.max(0, options.length - 1)) : 0;

  // the caret goes back once React commits the chosen name and before the next keystroke, since a deferred animation frame can move it mid-typing
  useLayoutEffect(() => {
    const pending = pendingSelection.current;
    pendingSelection.current = null;
    if (!pending || pending.text !== p.input || pending.token !== p.accountToken) return;
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(pending.caret, pending.caret);
  }, [p.input, p.accountToken]);

  useEffect(() => {
    const input = inputRef.current;
    const layer = highlightRef.current;
    if (!input || !layer) return;
    const sync = () => {
      layer.style.width = `${input.clientWidth}px`;
      layer.style.height = `${input.clientHeight}px`;
      layer.scrollTop = input.scrollTop;
      layer.scrollLeft = input.scrollLeft;
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(input);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!p.accountToken || queryText === undefined || !open) return;
    const abort = new AbortController();
    const key = queryKey;
    const timer = setTimeout(() => {
      void suggestAccounts(p.accountToken!, queryText, abort.signal).then(
        (accounts) => {
          if (!abort.signal.aborted) setResult({ key, accounts });
        },
        () => {
          if (!abort.signal.aborted) setResult({ key, accounts: [], failed: true });
        },
      );
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [p.accountToken, queryText, queryKey, open]);

  const choose = (account: AccountSuggestion): void => {
    if (!query) return;
    const next = insertAccount(p.input, query, account, mentions);
    setDraft({
      text: next.text,
      token: p.accountToken,
      mentions: next.mentions,
      accounts: [...draft.accounts.filter((a) => a.custId !== account.custId), account],
    });
    setPosition({ text: next.text, caret: next.caret });
    pendingSelection.current = { text: next.text, caret: next.caret, token: p.accountToken };
    p.onInput(next.text);
  };
  const submit = (): void => {
    if ((!p.live && p.busy) || !p.input.trim()) return;
    if (p.live) p.onSay(p.input);
    else p.onSend(p.input, mentions.length ? mentions : undefined);
  };
  const speaking = p.voice.state === 'model_speaking';

  return (
    <div
      className={['composer', p.voiceEnabled && p.voice.state !== 'idle' ? 'voice-on' : '', p.centred ? 'centred' : '']
        .filter(Boolean)
        .join(' ')}
    >
      {p.voiceEnabled && p.voice.state !== 'idle' && (
        <div
          className="voice-strip"
          data-state={p.voice.state}
          role="status"
          aria-live="polite"
          onClick={() => speaking && p.onInterrupt()}
          title={speaking ? 'Tap to interrupt' : undefined}
        >
          <Meter state={p.voice.state} />
          <span className="voice-hint">{p.voice.hint}</span>
          {p.voice.mode === 'fake' && <span className="voice-badge">offline simulator</span>}
          {p.live && !p.voice.muted && p.voice.inputMode !== 'push-to-talk' && (
            <button
              type="button"
              className="voice-speak"
              onClick={(e) => {
                e.stopPropagation();
                p.onListenOnce();
              }}
            >
              Speak
            </button>
          )}
          {p.live && p.voice.inputMode !== 'push-to-talk' && (
            <button
              type="button"
              className={p.voice.muted ? 'voice-speak voice-mute on' : 'voice-speak voice-mute'}
              aria-pressed={Boolean(p.voice.muted)}
              onClick={(e) => {
                e.stopPropagation();
                p.onMute(!p.voice.muted);
              }}
            >
              {p.voice.muted ? 'Unmute' : 'Mute'}
            </button>
          )}
          <button
            type="button"
            className="voice-speak voice-end"
            onClick={(e) => {
              e.stopPropagation();
              p.onEndVoice();
            }}
          >
            Stop
          </button>
        </div>
      )}

      <div className="composer-row">
        {p.voiceEnabled &&
          (p.live && p.voice.inputMode === 'push-to-talk' ? (
            <PushToTalk
              enabled={p.voice.state !== 'connecting' && !p.voice.inputPending}
              holding={Boolean(p.voice.holding)}
              onBegin={p.onPushBegin}
              onEnd={p.onPushEnd}
            />
          ) : (
            <button
              type="button"
              className={p.live ? 'mic on' : 'mic'}
              onClick={p.onToggleVoice}
              title={p.live ? 'End the voice session' : 'Start a voice session'}
              aria-label={p.live ? 'End the voice session' : 'Start a voice session'}
            >
              {p.live ? <StopIcon /> : <MicIcon size={22} />}
            </button>
          ))}
        <div
          className="account-field"
          onBlur={(e) => {
            // Dragging the native scrollbar can move focus to the popup.
            if (!e.relatedTarget || (e.relatedTarget !== inputRef.current && e.relatedTarget !== suggestionsRef.current)) setFocused(false);
          }}
          onKeyDown={(e) => {
            if (!open || e.nativeEvent.isComposing || e.key !== 'Escape') return;
            e.preventDefault();
            inputRef.current?.focus();
            setDismissed(locationKey);
          }}
        >
          {expanded && (
            <div className="account-suggestions" ref={suggestionsRef} tabIndex={-1}>
              <div className="account-suggestions-title">Accounts · current distributor</div>
              <ul id={listId} role="listbox" aria-label="Account suggestions">
                {options.map((account, i) => (
                  <li id={`${listId}-${i}`} key={account.custId} role="option" aria-selected={i === active}>
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={[account.name, account.accountNumber, account.customerType].filter(Boolean).join(' · ')}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => choose(account)}
                    >
                      <span>{account.name}</span>
                      <small>{[account.accountNumber, account.customerType].filter(Boolean).join(' · ')}</small>
                    </button>
                  </li>
                ))}
              </ul>
              {options.length === 0 && (
                <p role="status">
                  {result.key !== queryKey
                    ? 'Finding accounts…'
                    : result.failed
                      ? 'Suggestions unavailable. You can keep typing.'
                      : 'No matching accounts. Keep typing or press Esc.'}
                </p>
              )}
              {options.length > 0 && <p className="account-suggestions-help">↑ ↓ to choose · Enter or Tab to select · Esc to close</p>}
            </div>
          )}
          <div className="field">
            <div className={`mention-editor${!p.live && mentions.length ? ' has-mentions' : ''}`}>
              <div className="mention-highlights" ref={highlightRef} aria-hidden="true" hidden={p.live || mentions.length === 0}>
                {mentions.map((m, i) => (
                  <Fragment key={`${m.custId}-${m.start}`}>
                    {p.input.slice(i === 0 ? 0 : mentions[i - 1].end, m.start)}
                    <mark>{p.input.slice(m.start, m.end)}</mark>
                  </Fragment>
                ))}
                {p.input.slice(mentions.at(-1)?.end ?? 0)}
                {'\u200b'}
              </div>
              <textarea
                id="ask"
                ref={inputRef}
                rows={1}
                value={p.input}
                placeholder={p.live ? 'Type what you would say, then press Say' : 'Ask about an account'}
                aria-label={p.live ? 'Type something to Nudge' : 'Ask Nudge'}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={expanded}
                aria-controls={expanded ? listId : undefined}
                aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
                onScroll={(e) => {
                  if (highlightRef.current) {
                    highlightRef.current.scrollTop = e.currentTarget.scrollTop;
                    highlightRef.current.scrollLeft = e.currentTarget.scrollLeft;
                  }
                }}
                onFocus={() => setFocused(true)}
                onSelect={(e) => setPosition({ text: p.input, caret: e.currentTarget.selectionStart })}
                onChange={(e) => {
                  const next = e.target.value;
                  setDraft({
                    text: next,
                    token: p.accountToken,
                    mentions: updateMentions(p.input, next, mentions),
                    accounts: draft.accounts,
                  });
                  setPosition({ text: next, caret: e.target.selectionStart });
                  p.onInput(next);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (options.length && !e.shiftKey) {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      setHighlight({
                        key: selectionKey,
                        index: (active + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length,
                      });
                      return;
                    }
                    if (e.key === 'Tab' || e.key === 'Enter') {
                      e.preventDefault();
                      choose(options[active]);
                      return;
                    }
                  }
                  if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  submit();
                }}
              />
            </div>
            {!p.live && p.busy && p.onStop ? (
              <button type="button" className="send stop-answer" onClick={p.onStop} aria-label="Stop answer" title="Stop answer">
                <StopIcon />
              </button>
            ) : (
              <button
                type="button"
                className="send"
                onClick={submit}
                disabled={(!p.live && p.busy) || !p.input.trim()}
                aria-label={p.live ? 'Say' : 'Send'}
              >
                {p.live ? <span>Say</span> : <SendIcon />}
              </button>
            )}
          </div>
          {!p.live && mentions.length > 0 && (
            <div className="selected-accounts" aria-label="Selected accounts">
              {draft.accounts
                .filter((a) => mentions.some((m) => m.custId === a.custId))
                .map((a) => (
                  <button
                    type="button"
                    key={a.custId}
                    aria-label={`Remove account selection for ${a.name}`}
                    onClick={() => setDraft({ ...draft, mentions: mentions.filter((m) => m.custId !== a.custId) })}
                  >
                    <span>
                      @{a.name}
                      {a.accountNumber ? ` · ${a.accountNumber}` : ''}
                    </span>
                    <span aria-hidden="true">×</span>
                  </button>
                ))}
            </div>
          )}
          {!p.live && mentions.length === 0 && p.inView && (
            <div className="selected-accounts in-view" aria-label="Account open in the list">
              <button type="button" aria-label={`Stop asking about ${p.inView.name}`} onClick={p.onClearInView}>
                <span>
                  About {p.inView.name}
                  {p.inView.accountNumber ? ` · ${p.inView.accountNumber}` : ''}
                </span>
                <span aria-hidden="true">×</span>
              </button>
            </div>
          )}
        </div>
      </div>
      {!p.live && p.accountToken && (
        <p className={p.voiceEnabled ? 'account-mention-hint beside-mic' : 'account-mention-hint'}>Type @ to choose an account.</p>
      )}
    </div>
  );
}
