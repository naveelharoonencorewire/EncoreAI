import { Injectable } from '@nestjs/common';
import type { RealtimeTranscriptRequest } from '@nudge/shared';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setting } from './setting';

export interface TranscriptEntry {
  threadId?: string;
  messageId?: string;
  requestId?: string;
  replacesMessageId?: string;
  at: string;
  correlationId: string;
  sessionId: string;
  user: string;
  channel: 'text' | 'voice';
  kind: 'turn' | 'utterance';

  outcome?: string;
  // what the rep asked, or the tool the model called
  asked?: string;
  spoken?: string | null;
  written?: string | null;

  role?: 'user' | 'assistant';
  text?: string;
  source?: RealtimeTranscriptRequest['source'];
  figureCheck?: {
    ok: boolean;
    unsupported?: string[];
    // figures said in this answer that an earlier answer served
    carried?: string[];
  };
  bannedPhrases?: string[];
  // how the turn was routed and read (intent, tool, and each stage's note such as the item matched and its dates), to set a spoken turn beside a replay
  intent?: string | null;
  tool?: string | null;
  stages?: string[];
}

const DEFAULT_FILE = './logs/transcript.jsonl';

@Injectable()
export class TranscriptLog {
  private readonly file = setting('NUDGE_TRANSCRIPT_LOG', DEFAULT_FILE);
  private ready: Promise<void> | null = null;

  private ensureDir(): Promise<void> {
    this.ready ??= mkdir(dirname(this.file), { recursive: true }).then(() => undefined);
    return this.ready;
  }

  // fire and forget, logging must never break a reply
  append(entry: TranscriptEntry): void {
    void this.write(entry).catch((e: unknown) => {
      console.warn(`[nudge/api] transcript log failed: ${(e as Error).message}`);
    });
  }

  private async write(entry: TranscriptEntry): Promise<void> {
    await this.ensureDir();
    await appendFile(this.file, `${JSON.stringify(entry)}\n`, 'utf8');
  }
}
