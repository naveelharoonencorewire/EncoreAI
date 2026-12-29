import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { NUDGE_IDENTITY, SLOW_SEARCH_NOTE, STARTER_COUNT, VISIT_BRIEF_DIRECT, isSessionLive, suggestionsFor } from '@nudge/shared';
import type { AccountMention, AccountSearchListing, MessageRequest, MessageResponse, Thread, VoiceLabConfig } from '@nudge/shared';
import { getSuggestions, getThread, getVoiceLab, listAccounts, sendStreamMessage, stopMessage } from './api';
import { VoiceLab, voiceLabOffered } from './voice-lab';
import { newRequestId } from './progress';
import { revealText } from './message-stream';
import { updateMentions } from './account-autocomplete';
import { VoiceController } from './realtime/voice-controller';
import type { VoiceStatus } from './realtime/voice-controller';
import { cancelSpeech } from './realtime/speech';
import { SignIn } from './sign-in';
import { forget, resumeSession, revokeSession, storedToken } from './auth';
import { SESSION_EXPIRED, SESSION_REFUSED_EVENT } from './session-expiry';
import type { Session } from './auth';
import { useDisplay } from './display';
import { Sidebar } from './sidebar';
import type { SidebarProps } from './sidebar';
import { Composer } from './composer';
import type { ComposerProps } from './composer';
import { Message } from './message';
import { visitBriefAsk } from './brief-card';
import type { DisplayMessage } from './message';
import { MenuIcon, PlusIcon } from './icons';
import { NOTHING_TO_EXPORT, asksToExport, downloadConversation, exported, formatAsked } from './chat-export';
import { SaveMenu } from './save-menu';
import { scrollBehaviour } from './motion';
import { reloadForUpdate, useUpdateReady } from './update';
import { saveUpdateState, takeUpdateState } from './update-state';
import { installMobileLifecycle } from './mobile-lifecycle';
import { keepScreenAwake } from './screen-awake';
import { rememberOpenThread, rememberedThread } from './open-thread';
import type { ExportFormat } from './chat-export';

function firstVisitQuestions(account: string | null): string[] {
  return suggestionsFor([], [], account).questions;
}

function shownMessages(thread: Thread): DisplayMessage[] {
  return thread.messages.map((m) => ({
    id: m.id,
    editable: m.id === thread.editableMessageId,
    role: m.role,
    text: m.text,
    asOf: m.dataAsOf,
    outcome: m.outcome ?? undefined,
    via: m.via,
    ...(m.unspoken ? { unspoken: true as const } : {}),
    ...(m.answer?.liveTranscript ? { liveTranscript: m.answer.liveTranscript } : {}),
    chart: m.answer?.chart,
    availableChart: m.answer?.availableChart,
    schedule: m.answer?.schedule,
    brief: m.answer?.brief,
    account: m.answer?.account,
    tableSources: m.answer?.tableSources,
    sourceLocation: { threadId: thread.id, messageId: m.id },
  }));
}

// a status the server gave for this stop that asking again won't change, unlike a timeout, a rate limit or no answer at all
function refusedForGood(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function greeting(displayName: string): string {
  const hour = new Date().getHours();
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  // the fixture logins carry their role in brackets, which reads oddly in a greeting
  const first = displayName
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

const IDLE_VOICE: VoiceStatus = { state: 'idle', hint: 'Voice off', mode: null };

// kept in step with the breakpoint in the stylesheet
const WIDE = '(min-width: 64rem)';

function Dots() {
  return (
    <span className="hearing-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [resuming, setResuming] = useState(true);
  const [unreachable, setUnreachable] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const noticeTimer = useRef<number | undefined>(undefined);
  const [offline, setOffline] = useState(false);
  const [resumeTry, setResumeTry] = useState(0);
  const [sessionId, setSessionId] = useState<string>(() => crypto.randomUUID());
  const [threadId, setThreadId] = useState<string | undefined>(undefined);
  // read once, before anything writes it, so a reload reopens the conversation that was open and not the home screen
  const [reopenId] = useState(rememberedThread);
  const reopenTried = useRef(false);
  const conversationRef = useRef({ conversationId: sessionId, threadId });
  conversationRef.current = { conversationId: sessionId, threadId };
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState('');
  // the account open in the Accounts list, sent once with the next question typed
  const [inView, setInView] = useState<AccountSearchListing | null>(null);
  const [busy, setBusy] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [progressSaid, setProgressSaid] = useState('');
  const [slow, setSlow] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const typedRequestRef = useRef<{ body: MessageRequest; localId: string; version: number } | null>(null);
  const detachedRef = useRef<{ body: MessageRequest; localId: string; version: number } | null>(null);
  const detachTypedRef = useRef<() => void>(() => {});
  const reattachRef = useRef<(signedIn: string) => void>(() => {});
  const closeSessionRef = useRef<(note: string) => void>(() => {});
  const stopSaveRef = useRef<Promise<void> | null>(null);
  const retryStopRef = useRef<(() => void) | null>(null);
  const queueingRef = useRef(false);
  const [stopPending, setStopPending] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  const [voice, setVoice] = useState<VoiceStatus>(IDLE_VOICE);
  const [hasVoiceInput, setHasVoiceInput] = useState(false);
  const [partial, setPartial] = useState('');
  const [assistantPartial, setAssistantPartial] = useState('');
  const [sampleAccount, setSampleAccount] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<string[] | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [display, setDisplay] = useDisplay();
  const fresh = useUpdateReady();
  const [restoringUpdate, setRestoringUpdate] = useState(true);
  const voiceEnabled = session?.user.voiceEnabled === true;
  const voiceRef = useRef<VoiceController | null>(null);
  // the voice callbacks outlive the render that made them, so they read the conversation through this
  const messagesRef = useRef<DisplayMessage[]>(messages);
  messagesRef.current = messages;
  const threadRef = useRef<string | undefined>(threadId);
  threadRef.current = threadId;
  // counts new conversations and reopened ones, so a reply can tell whether it still belongs on screen
  const conversation = useRef(0);
  // sign-out keeps the page, so work still out when it happens must be able to tell nobody is signed in any more
  const sessionRef = useRef<Session | null>(session);
  sessionRef.current = session;
  const endRef = useRef<HTMLDivElement>(null);
  const followAnswer = useRef(true);
  const lastScrollTop = useRef(0);
  const [awayFromBottom, setAwayFromBottom] = useState(false);
  const token = session?.token ?? '';
  const [voiceLab, setVoiceLab] = useState<VoiceLabConfig | null>(null);
  const [voiceLabOpen, setVoiceLabOpen] = useState(false);
  useEffect(() => {
    setVoiceLab(null);
    setVoiceLabOpen(false);
    if (!token || !voiceLabOffered()) return;
    let live = true;
    void getVoiceLab(token).then((config) => {
      if (live) setVoiceLab(config);
    });
    return () => {
      live = false;
    };
  }, [token]);
  // two copies, since the top bar holding one is hidden once the sidebar stays open
  function voiceLabButton(className: string): JSX.Element {
    return (
      <button
        type="button"
        className={className}
        onClick={() => {
          voiceRef.current?.stop('user_stopped');
          setVoiceLabOpen(true);
        }}
      >
        Voice Tests
      </button>
    );
  }
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const streamRef = useRef(streamText);
  streamRef.current = streamText;
  detachTypedRef.current = detachTypedAnswer;
  reattachRef.current = reattach;
  closeSessionRef.current = closeSession;

  useEffect(() => {
    if (followAnswer.current) endRef.current?.scrollIntoView({ behavior: busy ? 'auto' : scrollBehaviour(), block: 'end' });
  }, [messages, voice, partial, assistantPartial, busy, streamText, progressSaid]);

  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), 20_000);
    return () => window.clearTimeout(timer);
  }, [busy]);

  useEffect(
    () => () => {
      requestRef.current?.abort();
      voiceRef.current?.stop('app_closed');
      cancelSpeech();
      window.clearTimeout(noticeTimer.current);
    },
    [],
  );

  useEffect(() => {
    let live = true;
    setStorageError(null);
    setUnreachable(false);
    void (async () => {
      try {
        const stored = await storedToken();
        if (!live) return;
        if (!stored) {
          setSession(null);
          return;
        }
        const next = await resumeSession(stored);
        if (!live) return;
        setUnreachable(next === 'unreachable');
        setSession(next === 'unreachable' ? null : next);
      } catch (error) {
        if (live) setStorageError((error as Error).message);
      } finally {
        if (live) setResuming(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [resumeTry]);

  // a request refused for the token on screen ends the session, and one refused for a token already gone changes nothing
  useEffect(() => {
    const onRefused = (event: Event): void => {
      const refused = (event as CustomEvent<string>).detail;
      if (!sessionRef.current || sessionRef.current.token !== refused) return;
      void forget(refused).catch(() => {});
      closeSessionRef.current(SESSION_EXPIRED);
    };
    window.addEventListener(SESSION_REFUSED_EVENT, onRefused);
    return () => window.removeEventListener(SESSION_REFUSED_EVENT, onRefused);
  }, []);

  useEffect(() => {
    const onNotice = (event: Event): void => setNotice((event as CustomEvent<string>).detail);
    window.addEventListener('nudge:notice', onNotice);
    return () => window.removeEventListener('nudge:notice', onNotice);
  }, []);

  useEffect(() => {
    let disposed = false;
    const remove = installMobileLifecycle({
      onBackground: () => {
        voiceRef.current?.stop('app_backgrounded');
        cancelSpeech();
        setPartial('');
        setAssistantPartial('');
        // the server finishes the answer while the app is away, and coming back asks for it again
        detachTypedRef.current();
      },
      onForeground: () => {
        const current = sessionRef.current;
        if (!current) return;
        void resumeSession(current.token)
          .then((next) => {
            if (disposed || sessionRef.current?.token !== current.token) return;
            if (next === 'unreachable') {
              setNotice('Nudge can’t be reached right now. Check the connection and try again.');
            } else if (!next) {
              closeSessionRef.current('Your session has ended. Please sign in again.');
            } else {
              sessionRef.current = next;
              setSession(next);
              setHistoryRefresh((n) => n + 1);
              reattachRef.current(next.token);
            }
          })
          .catch((error: Error) => {
            if (!disposed) setNotice(error.message);
          });
      },
      onBack: () => {
        // the open trigger is toggled so Back closes only the popover and not its drawer
        const popover = document.querySelector<HTMLElement>('[aria-haspopup][aria-expanded="true"]');
        if (popover) {
          popover.click();
          return true;
        }
        if (drawerRef.current) {
          setDrawer(false);
          return true;
        }
        if (document.activeElement instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) {
          document.activeElement.blur();
          return true;
        }
        return false;
      },
      onConnection: (connected) => setOffline(!connected),
      onError: setNotice,
    });
    return () => {
      disposed = true;
      remove();
    };
  }, []);

  // closing the tab is the commonest way a voice session ends, and nothing would tell the server otherwise
  useEffect(() => {
    const onLeave = (): void => {
      voiceRef.current?.stop('user_stopped');
      cancelSpeech();
    };
    window.addEventListener('pagehide', onLeave);
    return () => window.removeEventListener('pagehide', onLeave);
  }, []);

  useEffect(() => {
    if (!token) return;
    let live = true;
    void listAccounts(token).then((names) => {
      if (live) setSampleAccount(names[0] ?? null);
    });
    return () => {
      live = false;
    };
  }, [token]);

  const empty = messages.length === 0;
  useEffect(() => {
    if (!token || !empty) return;
    let live = true;
    void getSuggestions(token).then((s) => {
      if (live && s) setSuggested(s.questions);
    });
    return () => {
      live = false;
    };
  }, [token, empty]);

  // a drawer left open while the window widens would sit over the permanent sidebar with its scrim still up
  useEffect(() => {
    const wide = matchMedia(WIDE);
    const shut = (): void => {
      setWide(wide.matches);
      if (wide.matches) setDrawer(false);
    };
    wide.addEventListener('change', shut);
    return () => wide.removeEventListener('change', shut);
  }, []);

  const closeDrawer = useCallback(() => setDrawer(false), []);

  // the first question takes the middle of the screen away and whatever had focus in it
  const focusAfterFirst = useRef<'ask' | 'conversation' | null>(null);
  useEffect(() => {
    const to = focusAfterFirst.current;
    if (!to || (empty && !busy)) return;
    focusAfterFirst.current = null;
    document.getElementById(to)?.focus();
  }, [empty, busy]);

  function controller(): VoiceController {
    if (!voiceRef.current) {
      // a line or a saved thread that answers after the rep moved to another conversation belongs to the one it was spoken in
      const spokenIn = conversation.current;
      voiceRef.current = new VoiceController(
        token,
        {
          onThread: (id) => {
            if (spokenIn !== conversation.current) return;
            threadRef.current = id;
            setThreadId(id);
            setHistoryRefresh((n) => n + 1);
          },
          onLine: (l) => {
            if (spokenIn !== conversation.current) return;
            if (l.role === 'user') {
              // a spoken question is a new turn as a typed one is, so the chat follows its answer again even if a scroll caught it mid-way
              followAnswer.current = true;
              setHasVoiceInput(true);
              if (asksToExport(l.text) && messagesRef.current.length > 0) void saveConversation(messagesRef.current, formatAsked(l.text));
            }
            setMessages((m) => [
              ...m,
              {
                ...(l.messageId ? { id: l.messageId } : {}),
                // waits for Live's words rather than flashing the written answer first
                ...(l.liveKey ? { liveKey: l.liveKey, liveTranscript: '' } : {}),
                role: l.role,
                text: l.text,
                asOf: l.asOf,
                via: 'voice',
                ...(l.unspoken ? { unspoken: true as const } : {}),
                sources: l.sources,
                basis: l.basis,
                options: l.options,
                tableSources: l.tableSources,
                sourceLocation: l.sourceLocation,
                chart: l.chart,
                availableChart: l.availableChart,
                schedule: l.schedule,
                account: l.account,
                correlationId: l.correlationId,
                ...(l.brief ? { brief: l.brief } : {}),
              },
            ]);
          },
          onStatus: (s) => {
            if (s.state === 'requesting_permission') setHasVoiceInput(false);
            setVoice(s);
          },
          onPartial: (text) => setPartial(text),
          onAssistantPartial: (text) => setAssistantPartial(text),
          onSaid: (key, transcript) => {
            if (spokenIn !== conversation.current) return;
            setMessages((m) => m.map((x) => (x.liveKey === key ? { ...x, liveTranscript: transcript } : x)));
          },
          onUnsaid: (key) => {
            if (spokenIn !== conversation.current) return;
            setMessages((m) => m.map((x) => (x.liveKey === key ? { ...x, liveKey: undefined, liveTranscript: undefined } : x)));
          },
        },
        () => conversationRef.current,
        session?.user.voiceModel,
      );
    }
    return voiceRef.current;
  }

  async function saveConversation(kept: readonly DisplayMessage[], format: ExportFormat): Promise<string> {
    window.clearTimeout(noticeTimer.current);
    try {
      const outcome = await downloadConversation(kept, sessionRef.current?.user ?? null, format);
      const message = exported(format, outcome);
      setNotice(message);
      if (outcome === 'downloaded' || outcome === 'shared') {
        noticeTimer.current = window.setTimeout(() => setNotice((current) => (current === message ? '' : current)), 6000);
      }
      return message;
    } catch (error) {
      const message = (error as Error).message || 'This conversation could not be saved. Please try again.';
      setNotice(message);
      return message;
    }
  }

  function detachTypedAnswer() {
    const active = typedRequestRef.current;
    if (!active || !requestRef.current) return;
    detachedRef.current = active;
    requestRef.current.abort();
    requestRef.current = null;
    typedRequestRef.current = null;
    setBusy(false);
    setStreamText('');
    setProgressSaid('');
  }

  function reattach(signedIn: string) {
    const detached = detachedRef.current;
    detachedRef.current = null;
    if (detached && detached.version === conversation.current && !requestRef.current) void ask(detached.body, detached.localId, signedIn);
  }

  function stopTypedAnswer(focus = true) {
    const active = typedRequestRef.current;
    if (!active || !requestRef.current) return;
    const shown = streamRef.current;
    requestRef.current.abort();
    requestRef.current = null;
    typedRequestRef.current = null;
    setMessages((m) => [...m, { id: active.localId + '-stopped', role: 'assistant', text: shown, outcome: 'stopped' }]);
    setBusy(false);
    setStreamText('');
    setProgressSaid('');
    setStopPending(true);
    const save = () => {
      setStopFailed(false);
      const pending = stopMessage(token, active.body, shown).then(
        (r) => {
          if (active.version !== conversation.current) return;
          threadRef.current = r.threadId;
          setThreadId(r.threadId);
          setMessages((m) =>
            m.map((message) =>
              message.id === active.localId
                ? { ...message, id: r.userMessageId, editable: true }
                : message.id === active.localId + '-stopped'
                  ? { ...message, id: r.messageId, text: r.answer?.written ?? message.text }
                  : message,
            ),
          );
          setHistoryRefresh((n) => n + 1);
          stopSaveRef.current = null;
          retryStopRef.current = null;
          setStopPending(false);
          setNotice('');
        },
        async (error: unknown) => {
          // a refusal is final, so the conversation is read back as saved and the composer is let go
          if (!refusedForGood(error)) throw error;
          if (active.version !== conversation.current) return;
          stopSaveRef.current = null;
          retryStopRef.current = null;
          setStopPending(false);
          setStopFailed(false);
          const id = threadRef.current ?? active.body.threadId;
          const thread = id ? await getThread(token, id).catch(() => null) : null;
          if (active.version !== conversation.current) return;
          if (thread) {
            threadRef.current = thread.id;
            setThreadId(thread.id);
            setMessages(shownMessages(thread));
          }
          setNotice("This answer couldn't be saved as stopped.");
        },
      );
      stopSaveRef.current = pending;
      void pending.catch((error: Error) => {
        if (active.version !== conversation.current) return;
        setStopFailed(true);
        setNotice(error.message);
      });
    };
    retryStopRef.current = save;
    save();
    if (focus)
      window.setTimeout(() => {
        if (active.version === conversation.current) document.getElementById('ask')?.focus();
      }, 0);
  }

  async function send(text: string, mentions?: AccountMention[], editMessageId?: string, direct?: MessageRequest['direct']) {
    const trimmed = text.trim();
    if (!trimmed || busy || requestRef.current || queueingRef.current) return;
    detachedRef.current = null;
    const queuedIn = conversation.current;
    setInput('');
    if (stopSaveRef.current) {
      queueingRef.current = true;
      try {
        await stopSaveRef.current;
      } catch {
        setInput((draft) => draft || text);
        setNotice('Try stopping again before sending another message.');
        return;
      } finally {
        queueingRef.current = false;
      }
      if (queuedIn !== conversation.current || requestRef.current) return;
    }
    setDrawer(false);
    if (!editMessageId && asksToExport(trimmed)) {
      const asked: DisplayMessage = { role: 'user', text: trimmed };
      const kept = messages;
      const format = formatAsked(trimmed);
      const version = conversation.current;
      setMessages((m) => [...m, asked]);
      const result = kept.length > 0 ? await saveConversation(kept, format) : NOTHING_TO_EXPORT;
      if (version === conversation.current) setMessages((m) => [...m, { role: 'assistant', text: result, outcome: 'answered' }]);
      return;
    }
    // a typed question changes the conversation on the server, so the next voice start reads it again
    voiceRef.current?.stop();
    const localId = crypto.randomUUID();
    const offset = text.length - text.trimStart().length;
    const selected = mentions?.map((m) => ({ ...m, start: m.start - offset, end: m.end - offset }));
    setMessages((m) => {
      const at = editMessageId ? m.findIndex((message) => message.id === editMessageId) : -1;
      return [
        ...(at >= 0 ? m.slice(0, at) : m),
        { id: localId, role: 'user', text: trimmed, mentions: selected?.length ? selected : undefined },
      ];
    });
    // an account picked with @ is the one asked about, and an edit is asked again as it was first sent
    const about = inView && !editMessageId && !selected?.length ? Number(inView.id) : null;
    setInView(null);
    const body: MessageRequest = {
      sessionId,
      threadId: threadRef.current,
      text: trimmed,
      requestId: newRequestId(),
      editMessageId,
      accountMentions: selected?.length ? selected : undefined,
      ...(about !== null && Number.isSafeInteger(about) ? { accountInView: about } : {}),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(direct ? { direct } : {}),
    };
    await ask(body, localId, token);
  }

  // the same request id again finds the same answer on the server, still running or already saved
  async function ask(body: MessageRequest, localId: string, signedIn: string) {
    const editMessageId = body.editMessageId;
    followAnswer.current = true;
    setAwayFromBottom(false);
    setBusy(true);
    const askedIn = conversation.current;
    const request = new AbortController();
    requestRef.current = request;
    streamRef.current = '';
    setStreamText('');
    setProgressSaid('Connecting to Nudge');
    typedRequestRef.current = { body, localId, version: askedIn };
    const reveal = revealText((shown) => {
      if (requestRef.current === request) {
        streamRef.current = shown;
        setStreamText(shown);
      }
    }, request.signal);
    try {
      const r: MessageResponse = await sendStreamMessage(
        signedIn,
        body.sessionId,
        body.threadId,
        body.text,
        body.requestId!,
        {
          onProgress: (said) => {
            if (requestRef.current === request) setProgressSaid(said);
          },
          onText: reveal.push,
        },
        request.signal,
        body.accountMentions,
        editMessageId,
        body.direct,
        body.accountInView,
      );
      // a reply landing after the rep moved on belongs to the conversation it was asked in, and taking its thread here would carry that one on
      if (askedIn !== conversation.current || request.signal.aborted) return;
      threadRef.current = r.threadId;
      setThreadId(r.threadId);
      const reply = r.answer?.written ?? r.clarificationQuestion ?? '(no response)';
      // the finished answer is shown whole as soon as it lands, since typing out text already here only delays Copy
      setMessages((m) => [
        ...m.map((message) => (message.id === localId ? { ...message, id: r.userMessageId, editable: true } : message)),
        {
          id: r.messageId,
          role: 'assistant',
          text: reply,
          chart: r.answer?.chart,
          availableChart: r.answer?.availableChart,
          schedule: r.answer?.schedule,
          brief: r.answer?.brief,
          account: r.answer?.account,
          asOf: r.dataAsOf,
          outcome: r.outcome,
          options: r.clarificationOptions,
          correlationId: r.correlationId,
          tableSources: r.answer?.tableSources,
          sourceLocation: r.messageId ? { threadId: r.threadId, messageId: r.messageId } : undefined,
        },
      ]);
    } catch (e) {
      if (askedIn === conversation.current && !request.signal.aborted) {
        if (editMessageId && body.threadId) {
          await openThread(body.threadId);
          setNotice((e as Error).message || 'The edit could not be completed.');
        } else setMessages((m) => [...m, { role: 'assistant', text: `Error: ${(e as Error).message}`, outcome: 'error' }]);
      }
    } finally {
      reveal.dispose();
      if (requestRef.current === request) {
        requestRef.current = null;
        typedRequestRef.current = null;
        setBusy(false);
        setStreamText('');
        setProgressSaid('');
      }
      setHistoryRefresh((n) => n + 1);
    }
  }

  function toggleVoice() {
    if (!voiceEnabled || busy || requestRef.current || stopPending) return;
    const c = controller();
    if (isSessionLive(voice.state)) c.stop();
    else void c.start();
  }

  function sayVoice(text: string) {
    const trimmed = text.trim();
    if (!voiceEnabled || !trimmed) return;
    setInput('');
    void controller().say(trimmed);
  }

  // the question still out stops holding the composer, since its reply will not be shown here
  function leave() {
    conversation.current += 1;
    typedRequestRef.current = null;
    detachedRef.current = null;
    stopSaveRef.current = null;
    retryStopRef.current = null;
    setStopPending(false);
    setStopFailed(false);
    requestRef.current?.abort();
    requestRef.current = null;
    setBusy(false);
    setStreamText('');
    setProgressSaid('');
  }

  function stopVoice() {
    voiceRef.current?.stop();
    cancelSpeech();
    voiceRef.current = null;
    setVoice(IDLE_VOICE);
    setPartial('');
  }

  function reset() {
    leave();
    stopVoice();
    reopenTried.current = true;
    rememberOpenThread(undefined);
    setSessionId(crypto.randomUUID());
    setThreadId(undefined);
    setMessages([]);
    setInput('');
    setInView(null);
    setDrawer(false);
  }

  // everything the session was doing stops, so nothing still out lands on the sign-in screen
  function closeSession(note: string): void {
    conversation.current += 1;
    requestRef.current?.abort();
    requestRef.current = null;
    voiceRef.current?.stop('session_ended');
    cancelSpeech();
    sessionRef.current = null;
    voiceRef.current = null;
    setSession(null);
    setVoice(IDLE_VOICE);
    setBusy(false);
    setStreamText('');
    setProgressSaid('');
    setPartial('');
    setAssistantPartial('');
    setInput('');
    setInView(null);
    setSuggested(null);
    setMessages([]);
    setThreadId(undefined);
    setSessionId(crypto.randomUUID());
    setNotice(note);
  }

  // the tab may be handed to someone else, so nothing the last rep or distributor left is kept for the next
  function changeIdentity() {
    reset();
    setSampleAccount(null);
    setSuggested(null);
  }

  // a reopen the rep did not ask for, after a reload or an update, starts fresh when the server no longer has the conversation
  async function openThread(id: string, reopening = false) {
    leave();
    setInView(null);
    // a voice session left running would keep speaking into the conversation just opened and pull its thread back
    stopVoice();
    const openedIn = conversation.current;
    try {
      const thread = await getThread(token, id);
      // a conversation that arrives after the rep moved on, opened another or signed out belongs to nobody on screen now
      if (openedIn !== conversation.current || sessionRef.current?.token !== token) return;
      if (!thread) {
        if (reopening) rememberOpenThread(undefined);
        else setNotice('This conversation could not be loaded. Please try again.');
        return;
      }
      setMessages(shownMessages(thread));
      setThreadId(thread.id);
      setSessionId(thread.sessionId);
      setDrawer(false);
    } catch (error) {
      if (openedIn !== conversation.current) return;
      const answered = typeof (error as { status?: unknown }).status === 'number';
      setNotice(`This conversation could not be loaded. ${answered ? 'Please try again.' : 'Check the connection and try again.'}`);
    }
  }

  const live = voiceEnabled && isSessionLive(voice.state);
  useEffect(() => {
    if (resuming) return;
    let active = true;
    if (!token) {
      setRestoringUpdate(false);
      return;
    }
    void takeUpdateState(token).then((saved) => {
      if (!active) return;
      if (saved) {
        setInput(saved.draft);
        if (saved.threadId) {
          rememberOpenThread(saved.threadId);
          if (saved.threadId !== reopenId) {
            reopenTried.current = true;
            void openThreadRef.current(saved.threadId, true);
          }
        }
      }
      setRestoringUpdate(false);
    });
    return () => {
      active = false;
    };
  }, [token, resuming, reopenId]);

  useEffect(() => {
    if (!fresh || resuming || restoringUpdate || busy || stopPending || stopFailed || live) return;
    let active = true;
    void saveUpdateState(token, input, threadId).then((saved) => {
      if (active && saved) {
        if (threadId) rememberOpenThread(threadId);
        reloadForUpdate();
      }
    });
    return () => {
      active = false;
    };
  }, [fresh, resuming, restoringUpdate, busy, stopPending, stopFailed, live, token, input, threadId]);

  useEffect(() => (live ? keepScreenAwake() : undefined), [live]);

  // the stored id is left alone until its reopen has been tried, or the first render's empty conversation would erase it
  useEffect(() => {
    if (threadId !== undefined || reopenTried.current || !reopenId) rememberOpenThread(threadId);
  }, [threadId, reopenId]);

  const openThreadRef = useRef(openThread);
  openThreadRef.current = openThread;
  useEffect(() => {
    if (!token || !reopenId || reopenTried.current) return;
    reopenTried.current = true;
    void openThreadRef.current(reopenId, true).then(() => {
      if (threadRef.current === undefined) rememberOpenThread(undefined);
    });
  }, [token, reopenId]);
  const waiting = busy
    ? { said: progressSaid || 'Understanding your question', slow: slow && !streamText }
    : live && voice.lookingUp
      ? { said: voice.lookingUp, slow: Boolean(voice.lookingSlow) }
      : null;

  async function signOut() {
    voiceRef.current?.stop('user_stopped');
    const endingToken = sessionRef.current?.token;
    if (endingToken) void revokeSession(endingToken);
    const forgotten = forget(endingToken);
    sessionRef.current = null;
    setSession(null);
    changeIdentity();
    try {
      await forgotten;
    } catch (error) {
      setNotice((error as Error).message);
    }
  }

  // nothing is drawn until the stored token has been checked, so a signed-in rep never sees the form for a frame
  if (resuming) return <div className="booting" />;
  if (storageError || (unreachable && !session)) {
    return (
      <div className="booting unreachable">
        <div className="broke" role="alert">
          <strong>{storageError ? 'Your saved sign-in could not be read.' : 'Nudge can’t be reached right now.'}</strong>
          <span>{storageError ?? 'You’re still signed in. Check the connection, then try again.'}</span>
          <button
            type="button"
            onClick={() => {
              setResuming(true);
              setResumeTry((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!session)
    return (
      <>
        <SignIn
          onSignedIn={(next) => {
            sessionRef.current = next;
            setSession(next);
          }}
        />
        {notice && (
          <div className="app-notice floating" role="status">
            {notice}
          </div>
        )}
      </>
    );

  const starters = suggested ?? firstVisitQuestions(sampleAccount);
  const centred = empty && !busy;

  const sidebarProps: SidebarProps = {
    session,
    open: drawer,
    offscreen: !wide && !drawer,
    modal: !wide && drawer,
    onClose: closeDrawer,
    threadId,
    historyRefresh,
    display,
    voice,
    voiceEnabled,
    onDisplay: setDisplay,
    onNew: reset,
    onAsk: (q) => void send(q),
    onViewAccount: setInView,
    inViewId: inView?.id ?? null,
    onOpenThread: (id) => void openThread(id),
    onSwitched: (next, from, keep) => {
      // a switch that answers after its rep signed out, or after someone else signed in, belongs to nobody on this tab now
      if (sessionRef.current?.token !== from) {
        void revokeSession(next.token);
        return;
      }
      // a token the device could not store is revoked by keep, so the rep stays where they were
      void keep().then(
        () => {
          sessionRef.current = next;
          setSession(next);
          changeIdentity();
        },
        (error: Error) => setNotice(error.message),
      );
    },
    onDevSwitch: reset,
    onSignOut: () => void signOut(),
    onSave: messages.length > 0 ? (format) => void saveConversation(messages, format) : undefined,
  };

  const composerProps: ComposerProps = {
    accountToken: token,
    inView: inView ? { name: inView.name, accountNumber: inView.accountNumber } : null,
    onClearInView: () => setInView(null),
    input,
    onInput: setInput,
    busy,
    onStop: stopTypedAnswer,
    voiceEnabled,
    live,
    voice,
    onSend: (t, mentions) => {
      if (centred) focusAfterFirst.current = 'ask';
      void send(t, mentions);
    },
    onSay: (t) => {
      if (centred) focusAfterFirst.current = 'ask';
      sayVoice(t);
    },
    onToggleVoice: toggleVoice,
    onEndVoice: () => voiceRef.current?.stop('user_stopped'),
    onInterrupt: () => controller().interrupt(),
    onListenOnce: () => controller().listenOnce(),
    onMute: (on) => voiceRef.current?.setMuted(on),
    onPushBegin: () => voiceRef.current?.beginPushToTalk(),
    onPushEnd: (cancelled) => voiceRef.current?.endPushToTalk(cancelled),
  };

  return (
    <div className="app">
      <a
        className="skip-link"
        href="#ask"
        inert={!wide && drawer}
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('ask')?.focus();
        }}
      >
        Skip to the question box
      </a>
      <Sidebar {...sidebarProps} />

      <div className="main" inert={!wide && drawer}>
        <header className="topbar">
          <button type="button" className="icon-button" aria-label="Open accounts and conversations" onClick={() => setDrawer(true)}>
            <MenuIcon />
          </button>
          <span className="topbar-brand">
            <img className="lockup on-light" src="/brand/idea-datawhispers-navy.svg" alt="IDEA Data Whispers" />
            <img className="lockup on-dark" src="/brand/idea-datawhispers.svg" alt="" />
            <span className="product">Nudge</span>
          </span>
          <span className="topbar-actions">
            {voiceLab && voiceLabButton('voice-lab-open')}
            {messages.length > 0 && <SaveMenu inTopBar onSave={(format) => void saveConversation(messages, format)} />}
            <button type="button" className="icon-button" aria-label="New conversation" onClick={reset}>
              <PlusIcon />
            </button>
          </span>
        </header>
        {voiceLab && voiceLabButton('voice-lab-open voice-lab-corner')}

        {(offline || notice || stopFailed) && (
          <div className="app-notice" role="status">
            <span>{offline ? 'You’re offline. Connect to the internet to ask Nudge or load account data.' : notice}</span>
            {stopFailed && (
              <button type="button" onClick={() => retryStopRef.current?.()}>
                Try stopping again
              </button>
            )}
            {!offline && (
              <button type="button" onClick={() => setNotice('')} aria-label="Dismiss message">
                Dismiss
              </button>
            )}
          </div>
        )}

        <main
          className="chat"
          id="conversation"
          tabIndex={-1}
          aria-busy={busy}
          onScroll={(event) => {
            const el = event.currentTarget;
            const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
            // only the rep moving up stops the follow, since a smooth scroll to the end is still short of it while the answer grows
            if (el.scrollTop < lastScrollTop.current - 2) followAnswer.current = false;
            else if (nearEnd) followAnswer.current = true;
            lastScrollTop.current = el.scrollTop;
            setAwayFromBottom(!nearEnd && !followAnswer.current);
          }}
        >
          {/* the greeting is the page's heading until the first question, and a screen reader still needs one after it */}
          {!empty && <h1 className="visually-hidden">Conversation with Nudge</h1>}
          <div className="column" role="log">
            {empty && (
              <section className="welcome">
                <div className="welcome-head">
                  <h1 className="welcome-title">{greeting(session.user.displayName)}</h1>
                  <p className="welcome-lead">
                    {NUDGE_IDENTITY}.{' '}
                    {voiceEnabled ? 'Ask about an account, or tap the mic and talk it through.' : 'Ask about an account to get started.'}
                  </p>
                </div>
                {/* sized so the pointing hand sits level with the box it points at */}
                <img className="welcome-robot" src="/brand/nudge-point.webp" alt="" width="496" height="720" />
                <div className="welcome-ask">
                  {centred && <Composer {...composerProps} centred />}
                  <ul className="suggestions">
                    {starters.slice(0, STARTER_COUNT).map((q) => (
                      <li key={q}>
                        <button
                          type="button"
                          onClick={() => {
                            focusAfterFirst.current = 'conversation';
                            void send(q);
                          }}
                        >
                          {q}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            {messages.map((m, i) => (
              <Message
                key={m.id ?? i}
                message={m}
                onVisualize={(visualized) =>
                  setMessages((current) => current.map((message, index) => (index === i ? { ...message, visualized } : message)))
                }
                onEdit={
                  !busy &&
                  !stopPending &&
                  !live &&
                  m.role === 'user' &&
                  !m.via &&
                  m.editable &&
                  m.id &&
                  messages.slice(i + 1).every((next) => next.role !== 'user')
                    ? (text) => void send(text, updateMentions(m.text, text, m.mentions ?? []), m.id)
                    : undefined
                }
                token={token}
                choicesEnabled={
                  !busy && (!m.via || live) && messages.slice(i + 1).every((next) => next.role !== 'user' && !next.options?.length)
                }
                onAsk={(t) => (m.via && live ? sayVoice(t) : void send(t))}
                onBrief={(account) => {
                  const asked = visitBriefAsk(account.name);
                  void send(
                    asked,
                    [{ custId: account.custId, start: asked.length - account.name.length, end: asked.length }],
                    undefined,
                    VISIT_BRIEF_DIRECT,
                  );
                }}
              />
            ))}

            {busy && streamText && (
              <Message message={{ role: 'assistant', text: streamText, streaming: true }} token={token} onAsk={(t) => void send(t)} />
            )}

            {waiting && (!busy || !streamText) && (
              <div className="msg assistant provisional" role="status">
                <div className="avatar" aria-hidden="true" />
                <div className="answer">
                  <span className="thinking">
                    {waiting.said}
                    <Dots />
                  </span>
                  {waiting.slow && (
                    <span className="thinking-note">
                      {busy ? 'Still working on your answer. You can keep this page open.' : SLOW_SEARCH_NOTE}
                    </span>
                  )}
                </div>
              </div>
            )}

            {live && voice.state === 'listening' && !voice.muted && (hasVoiceInput || partial.trim()) && (
              <div className="msg user provisional">
                <div className="bubble">
                  {partial.trim() ? (
                    <p className="user-text">{partial}</p>
                  ) : (
                    <span className="hearing">
                      Listening
                      <Dots />
                    </span>
                  )}
                </div>
              </div>
            )}

            {live && assistantPartial.trim() && (
              <div className="msg assistant provisional">
                <div className="avatar" aria-hidden="true" />
                <div className="answer">
                  <p className="spoken-partial">{assistantPartial}</p>
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>
        </main>

        {!empty && awayFromBottom && (
          <button
            type="button"
            className="scroll-to-bottom quiet"
            onClick={() => {
              followAnswer.current = true;
              setAwayFromBottom(false);
              endRef.current?.scrollIntoView({ behavior: scrollBehaviour(), block: 'end' });
            }}
          >
            Scroll to bottom ↓
          </button>
        )}
        {!centred && <Composer {...composerProps} />}
      </div>
      {voiceLab && voiceLabOpen && <VoiceLab token={token} config={voiceLab} onClose={() => setVoiceLabOpen(false)} />}
    </div>
  );
}
