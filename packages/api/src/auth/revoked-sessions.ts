import { Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setting } from '../common/setting';

// beside the transcripts, since that folder is the one a container keeps across a redeploy
const DEFAULT_FILE = './logs/revoked-sessions.json';

const HELD_MAX = 20_000;

// a token is held by its hash and the moment it would have expired anyway, so the file names nobody and empties itself
type Held = Record<string, number>;

// tokens signed out before they expired, which the verifier refuses, kept in a file so a restart does not let them back in
export class RevokedSessions {
  private readonly logger = new Logger('auth');
  private readonly held: Map<string, number>;
  now: () => number = Date.now;

  constructor(private readonly file: string = setting('NUDGE_REVOKED_SESSIONS', DEFAULT_FILE)) {
    this.held = new Map(Object.entries(this.load()));
    this.prune();
  }

  revoke(token: string, expiresAt: number): void {
    this.prune();
    if (this.held.size >= HELD_MAX) this.held.delete(this.held.keys().next().value!);
    this.held.set(keyOf(token), expiresAt);
    this.save();
  }

  has(token: string | undefined): boolean {
    const until = this.held.get(keyOf(token ?? ''));
    return until !== undefined && until > this.now();
  }

  private prune(): void {
    const now = this.now();
    for (const [k, until] of this.held) if (until <= now) this.held.delete(k);
  }

  private load(): Held {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      return parsed && typeof parsed === 'object' ? (parsed as Held) : {};
    } catch {
      return {};
    }
  }

  // written whole to a side file and renamed over, so a crash mid-write cannot leave half a list that reads as none
  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const side = `${this.file}.tmp`;
      writeFileSync(side, JSON.stringify(Object.fromEntries(this.held)));
      renameSync(side, this.file);
    } catch (e) {
      this.logger.warn(`could not save signed out sessions, held in memory only until restart: ${(e as Error).message}`);
    }
  }
}

// the token as the verifier reads it, with or without the scheme word, hashed so the file holds no credential
export function keyOf(token: string): string {
  const raw = token.replace(/^Bearer\s+/i, '').trim();
  return createHash('sha256').update(raw).digest('base64url');
}
