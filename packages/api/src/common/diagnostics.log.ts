import { Injectable } from '@nestjs/common';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { RealtimeDiagnosticLine, RealtimeTurnReport } from '@nudge/shared';
import { setting } from './setting';

export interface DiagnosticEntry extends RealtimeDiagnosticLine {
  sessionId: string;
  user: string;
  // when the server received it, which is not when the browser wrote it
  receivedAt: string;
}

const DEFAULT_FILE = './logs/voice-diagnostics.jsonl';

// one line per spoken turn the browser reports, counts only and never the words
export function turnLine(turn: RealtimeTurnReport, user: string, receivedAt: string): DiagnosticEntry {
  return {
    at: new Date(turn.endedAt || Date.now()).toISOString(),
    level: 'info',
    scope: 'turn',
    message: 'turn reported',
    data: {
      turnId: turn.turnId,
      exchangeId: turn.exchangeId,
      purpose: turn.purpose ?? 'conversation',
      model: turn.model,
      usage: turn.usage,
      heard: String(turn.heard ?? '').trim().length > 0,
      toolCalls: turn.toolCalls.length,
      tools: turn.toolCalls.map((c) => c.name),
      spoke: turn.textDeltas > 0 || turn.audioDeltas > 0,
      status: turn.status,
    },
    sessionId: turn.sessionId,
    user,
    receivedAt,
  };
}

@Injectable()
export class DiagnosticsLog {
  private readonly file = setting('NUDGE_DIAGNOSTICS_LOG', DEFAULT_FILE);
  private ready: Promise<void> | null = null;

  private ensureDir(): Promise<void> {
    this.ready ??= mkdir(dirname(this.file), { recursive: true }).then(() => undefined);
    return this.ready;
  }

  // fire and forget, since a diagnostic that breaks a reply is worse than no diagnostic
  append(entries: DiagnosticEntry[]): void {
    if (entries.length === 0) return;
    void this.write(entries).catch((e: unknown) => {
      console.warn(`[nudge/api] diagnostics log failed: ${(e as Error).message}`);
    });
  }

  private async write(entries: DiagnosticEntry[]): Promise<void> {
    await this.ensureDir();
    await appendFile(this.file, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8');
  }
}
