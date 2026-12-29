import { ScheduleCard } from './schedule-card';
import { AnswerVisualization } from './answer-visualization';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { isAnswerChart, isVisitBrief, splitBasis, splitSources } from '@nudge/shared';
import type { GeneratedAnswer } from '@nudge/shared';
import { spokenTranscriptDisplay } from './realtime/transcript-display';
import type {
  AccountMention,
  AnswerChart,
  CalendarDraft,
  MessageOutcome,
  SourceLink,
  SourceLocation,
  TableSourceRef,
  VisitBrief,
} from '@nudge/shared';
import { BriefCard } from './brief-card';
import { FactsBlock, FramingBlock, splitFraming } from './answer-framing';
import { SourcePill } from './sources';
import { ErrorBoundary } from './error-boundary';
import { ChartIcon, CopyIcon, PencilIcon } from './icons';
import { answerText } from './chat-export';
import { copyText } from './device-actions';
import { tablePreferencesOwner } from './table-preferences';

export interface DisplayMessage {
  id?: string;
  editable?: boolean;
  // the accounts picked with @ in a question, so an edit keeps the picks its words still name
  mentions?: AccountMention[];
  tableSources?: TableSourceRef[];
  sourceLocation?: SourceLocation;
  chart?: AnswerChart;
  availableChart?: AnswerChart;
  visualized?: boolean;
  schedule?: CalendarDraft;
  brief?: VisitBrief;
  // the account the answer is about, for the visit brief button
  account?: GeneratedAnswer['account'];
  role: 'user' | 'assistant';
  text: string;
  asOf?: string | null;
  outcome?: MessageOutcome | 'error';
  options?: string[];
  via?: 'voice';
  unspoken?: true;
  correlationId?: string;
  // carried beside the text on the voice path, where the written answer never arrives
  sources?: SourceLink[];
  basis?: string | null;
  streaming?: boolean;
  // a voice answer's live line, and the words Nudge actually said for it, shown with the full report behind View full answer
  liveKey?: string;
  liveTranscript?: string;
}

interface Props {
  onVisualize?: (shown: boolean) => void;
  onEdit?: (text: string) => void;
  choicesEnabled?: boolean;
  message: DisplayMessage;
  token: string;
  onAsk: (text: string) => void;
  onBrief?: (account: { custId: number; name: string }) => void;
}

export function Message({ message: m, token, onAsk, onBrief, onEdit, onVisualize, choicesEnabled = true }: Props): JSX.Element {
  // the sources come off first, so neither the facts nor the framing carries a link
  const parsed = splitSources(m.text);
  const { body, basis: written } = splitBasis(parsed.body);
  const basis = m.basis ?? written;
  const sources = m.sources ?? parsed.sources;
  const { facts, framing } = splitFraming(body);
  const complete = m.role === 'assistant' && m.outcome !== 'error' && m.outcome !== 'stopped' && !m.streaming;
  const answered = complete && m.liveTranscript !== '';
  const brief = answered && isVisitBrief(m.brief) ? m.brief : null;
  const [expandedChart, setExpandedChart] = useState<AnswerChart>();
  const chart = m.chart ?? (expandedChart === m.availableChart ? expandedChart : undefined);
  const canVisualize = answered && !m.chart && isAnswerChart(m.availableChart);
  const chartId = useId();
  const spoken = m.role === 'assistant' ? spokenTranscriptDisplay(m.liveTranscript, m.text, m.account) : undefined;
  // a voice answer whose words have not started yet, which shows nothing written until they do
  const awaitingWords = m.role === 'assistant' && m.liveTranscript !== undefined && !spoken;
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(m.text);
  const editField = useRef<HTMLTextAreaElement>(null);
  const isEditing = editing && Boolean(onEdit) && !m.via;
  const editButton = useRef<HTMLButtonElement>(null);
  const cancelled = useRef(false);
  const cancelEdit = () => {
    cancelled.current = true;
    setEditing(false);
  };
  useLayoutEffect(() => {
    // a cancelled edit hands focus back to the button that opened it, since the editor it was in is gone
    if (!isEditing && cancelled.current) {
      cancelled.current = false;
      editButton.current?.focus();
    }
    if (!isEditing || !editField.current) return;
    const field = editField.current;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [isEditing]);
  useLayoutEffect(() => {
    if (!isEditing || !editField.current) return;
    const field = editField.current;
    field.style.height = '0px';
    field.style.height = Math.max(field.scrollHeight, 48) + 'px';
  }, [isEditing, editText]);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copy = (): void => {
    setCopyFailed(false);
    void copyText(spoken ?? answerText(m)).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      },
      () => {
        setCopied(false);
        setCopyFailed(true);
      },
    );
  };

  if (m.role === 'user') {
    return (
      <div className={isEditing ? 'msg user is-editing' : 'msg user'}>
        <ErrorBoundary area="the user message">
          {isEditing ? (
            <form
              className="message-editor"
              aria-label="Edit message"
              onSubmit={(event) => {
                event.preventDefault();
                if (editText.trim()) {
                  setEditing(false);
                  onEdit?.(editText);
                }
              }}
            >
              <textarea
                ref={editField}
                aria-label="Edit your latest message"
                value={editText}
                rows={2}
                spellCheck={false}
                data-gramm="false"
                data-enable-grammarly="false"
                onChange={(event) => setEditText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    cancelEdit();
                  }
                }}
              />
              <div className="message-editor-actions">
                <button type="button" className="message-edit-cancel" onClick={cancelEdit}>
                  Cancel
                </button>
                <button type="submit" className="message-edit-send" disabled={!editText.trim()}>
                  Send
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="bubble">
                {m.via === 'voice' && <span className="said">Said</span>}
                <p className="user-text">{facts}</p>
              </div>
              {onEdit && !m.via && (
                <div className="user-message-actions">
                  <button
                    type="button"
                    ref={editButton}
                    className="edit-message"
                    aria-label="Edit message"
                    title="Edit message"
                    onClick={() => {
                      setEditText(m.text);
                      setEditing(true);
                    }}
                  >
                    <PencilIcon />
                  </button>
                </div>
              )}
            </>
          )}
        </ErrorBoundary>
      </div>
    );
  }

  return (
    <div className={m.outcome === 'error' ? 'msg assistant failed' : 'msg assistant'}>
      <div className="avatar" aria-hidden="true" />
      <div className={m.streaming ? 'answer streaming-answer' : 'answer'} aria-busy={m.streaming || undefined}>
        <ErrorBoundary area="the assistant message">
          {m.via === 'voice' && !m.unspoken && <span className="said">Spoken</span>}
          {awaitingWords ? (
            <p className="live-transcript" aria-label="Nudge is about to answer">
              <span className="hearing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </p>
          ) : spoken ? (
            // a voice answer shows only the words Nudge said aloud
            <p className="live-transcript">{spoken}</p>
          ) : brief ? (
            <BriefCard brief={brief} />
          ) : (
            <>
              <FactsBlock text={facts} preferenceOwner={tablePreferencesOwner(token)} />
              {m.outcome === 'stopped' && <p className="answer-stopped">Stopped</p>}
              <FramingBlock lines={framing} />
            </>
          )}
          {spoken && brief && <BriefCard brief={brief} />}
          {complete && m.schedule && <ScheduleCard draft={m.schedule} />}
          {answered && <div id={chartId}>{chart && <AnswerVisualization chart={chart} />}</div>}
          {m.options && m.options.length > 0 && (
            <div className="options">
              {m.options.map((o, index) => (
                <button type="button" key={`${index}-${o}`} disabled={!choicesEnabled} onClick={() => onAsk(o)}>
                  {index + 1}. {o}
                </button>
              ))}
            </div>
          )}
          {!!m.options?.length && choicesEnabled && (
            <p className="clarification-help">Choose a button, or say or type “option 1”, “option 2”, and so on.</p>
          )}
          {(basis || sources.length > 0 || m.tableSources?.length || m.asOf) && (
            <div className="answer-meta">
              {m.asOf && <span className="as-of">Data as of {m.asOf}</span>}
              {basis && (
                <span className="basis" title="Not from your own data">
                  {basis}
                </span>
              )}
              <SourcePill sources={sources} tableSources={m.tableSources} token={token} location={m.sourceLocation} />
            </div>
          )}
          {answered && (
            <div className="answer-actions">
              <button type="button" className="quiet" onClick={copy}>
                <CopyIcon />
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              {m.account && !brief && onBrief && (
                <button type="button" className="quiet" onClick={() => m.account && onBrief(m.account)}>
                  <span>Visit brief</span>
                </button>
              )}
              {canVisualize && (
                <button
                  type="button"
                  className="quiet"
                  aria-expanded={Boolean(chart)}
                  aria-controls={chartId}
                  onClick={() => {
                    setExpandedChart(chart ? undefined : m.availableChart);
                    onVisualize?.(!chart);
                  }}
                >
                  <ChartIcon />
                  <span>{chart ? 'Hide visual' : 'Visualize'}</span>
                </button>
              )}
              {copyFailed && <span role="status">Could not copy. Please try again.</span>}
            </div>
          )}
        </ErrorBoundary>
      </div>
    </div>
  );
}
