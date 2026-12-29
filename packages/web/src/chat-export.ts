import { isAnswerChart, splitBasis, splitSources, withoutLongDashes } from '@nudge/shared';
import type { AnswerChart, SignedInUser, SourceLink } from '@nudge/shared';
import type { DisplayMessage } from './message';
import { Capacitor } from '@capacitor/core';
import type { ShareOutcome } from './native-files';

function day(now: Date): string {
  const date = now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const time = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${date}, ${time}`;
}

function shownChart(m: DisplayMessage): AnswerChart | undefined {
  const chart = m.chart ?? (m.visualized ? m.availableChart : undefined);
  return m.role === 'assistant' && !m.streaming && m.outcome !== 'error' && m.outcome !== 'stopped' && isAnswerChart(chart)
    ? chart
    : undefined;
}

export function chartText(chart?: AnswerChart): string[] {
  return chart
    ? [
        chart.title,
        `${chart.measure} · ${chart.unit === 'money' ? 'dollars' : chart.unit === 'percent' ? 'percent' : 'count'}`,
        chart.period,
        `Source: ${chart.source} · Data as of ${chart.asOf}`,
        ...(chart.partial ? ['Showing available results; this is not the complete dataset.'] : []),
        ...chart.points.map((point) => `${point.label}: ${point.display}`),
      ]
    : [];
}

function turn(m: DisplayMessage): string[] {
  if (m.role === 'user') return [`You${m.via === 'voice' ? ' (spoken)' : ''}: ${m.text.trim()}`];
  const parsed = splitSources(m.text);
  const { body, basis: written } = splitBasis(parsed.body);
  const basis = m.basis ?? written;
  const sources = m.sources ?? parsed.sources;
  return [
    `Nudge${m.via === 'voice' && !m.unspoken ? ' (spoken)' : ''}:`,
    body.replace(/^#{1,6}\s+/gm, '').trim(),
    ...chartText(shownChart(m)),
    ...(m.outcome === 'stopped' ? ['Stopped'] : []),
    ...(m.asOf ? [`Data as of ${m.asOf}`] : []),
    ...(basis ? [`Basis: ${basis}`] : []),
    ...(sources.length > 0 ? ['Sources:', ...sources.map((s) => `- ${s.name}: ${s.url}`)] : []),
  ];
}

export function answerText(m: DisplayMessage): string {
  return withoutLongDashes(
    turn(m)
      .slice(m.role === 'user' ? 0 : 1)
      .join('\n'),
  );
}

export type ExportFormat = 'text' | 'word' | 'pdf';

export interface ExportTurn {
  speaker: string;
  lines: string[];
  meta: string[];
  sources: SourceLink[];
  chart?: AnswerChart;
}

export interface ExportDoc {
  title: string;
  subtitle: string[];
  turns: ExportTurn[];
}

export function conversationDoc(messages: readonly DisplayMessage[], user: SignedInUser | null, now: Date = new Date()): ExportDoc {
  const clean = (s: string): string => withoutLongDashes(s);
  const turns = messages
    .filter((m) => m.text.trim().length > 0 || m.outcome === 'stopped')
    .map((m): ExportTurn => {
      const spoken = m.via === 'voice' && !m.unspoken ? ' (spoken)' : '';
      if (m.role === 'user') return { speaker: `You${spoken}`, lines: [clean(m.text.trim())], meta: [], sources: [] };
      const parsed = splitSources(m.text);
      const { body, basis: written } = splitBasis(parsed.body);
      const basis = m.basis ?? written;
      return {
        speaker: `Nudge${spoken}`,
        lines: clean(body.replace(/^#{1,6}\s+/gm, '').trim())
          .split('\n')
          .filter((l) => l.trim().length > 0),
        meta: [
          ...(m.outcome === 'stopped' ? ['Stopped'] : []),
          ...(m.asOf ? [`Data as of ${m.asOf}`] : []),
          ...(basis ? [`Basis: ${clean(basis)}`] : []),
        ],
        sources: m.sources ?? parsed.sources,
        ...(shownChart(m) ? { chart: shownChart(m) } : {}),
      };
    });
  return {
    title: 'Nudge conversation',
    subtitle: [...(user ? [`${user.displayName}${user.entity ? `, ${user.entity.name}` : ''}`] : []), `Saved ${day(now)}`],
    turns,
  };
}

export function conversationText(messages: readonly DisplayMessage[], user: SignedInUser | null, now: Date = new Date()): string {
  const head = [
    'Nudge conversation',
    ...(user ? [`${user.displayName}${user.entity ? `, ${user.entity.name}` : ''}`] : []),
    `Saved ${day(now)}`,
  ];
  const turns = messages.filter((m) => m.text.trim().length > 0 || m.outcome === 'stopped').map((m) => turn(m).join('\n'));
  return withoutLongDashes([head.join('\n'), ...turns].join('\n\n')) + '\n';
}

export function conversationFileName(now: Date = new Date(), format: ExportFormat = 'text'): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `nudge-conversation-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.${EXTENSION[format]}`;
}

const ASKS_FOR_IT =
  /\b(?:export|download|save|send|email|e-mail|give me|get me|copy)\b[\w\s]{0,30}?\b(?:chat|conversation|transcript|thread|chat history)\b(?!\s*starters?)|^\s*(?:full\s+)?transcript(?:\s+please)?\s*[.!?]*\s*$/i;

export function asksToExport(text: string): boolean {
  return ASKS_FOR_IT.test(String(text ?? ''));
}

const EXTENSION: Record<ExportFormat, string> = { text: 'txt', word: 'docx', pdf: 'pdf' };
const FORMAT_NAME: Record<ExportFormat, string> = { text: 'a text file', word: 'a Word document', pdf: 'a PDF' };

export function formatAsked(text: string): ExportFormat {
  if (/\bpdf\b/i.test(text)) return 'pdf';
  if (/\b(word|docx?)\b/i.test(text)) return 'word';
  return 'text';
}

export type ExportOutcome = 'downloaded' | ShareOutcome;

export function exported(format: ExportFormat = 'text', outcome: ExportOutcome = 'downloaded'): string {
  if (outcome === 'cancelled') return 'Saving this conversation was cancelled.';
  if (outcome === 'dismissed') return 'The share sheet closed. You can save or share this conversation again from Save.';
  return `Here's this conversation as ${FORMAT_NAME[format]}, with every question and answer, their dates and sources. ${outcome === 'shared' ? 'It was handed to the app you selected.' : "It's downloading now."}`;
}

export const NOTHING_TO_EXPORT =
  "There's nothing in this conversation to save yet. Ask me something first and I can give you the whole thing as a text file.";

export async function downloadConversation(
  messages: readonly DisplayMessage[],
  user: SignedInUser | null,
  format: ExportFormat = 'text',
): Promise<ExportOutcome> {
  const now = new Date();
  const blob =
    format === 'text'
      ? new Blob([conversationText(messages, user, now)], { type: 'text/plain;charset=utf-8' })
      : await import('./chat-export-docs').then((d) =>
          format === 'word' ? d.wordBlob(conversationDoc(messages, user, now)) : d.pdfBlob(conversationDoc(messages, user, now)),
        );
  if (Capacitor.isNativePlatform()) {
    const { shareFile } = await import('./native-files');
    return shareFile(blob, conversationFileName(now, format));
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = conversationFileName(now, format);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return 'downloaded';
}
