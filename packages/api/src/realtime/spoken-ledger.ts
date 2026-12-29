import { Injectable, Logger } from '@nestjs/common';
import { INDUSTRY_TOOL, RESEARCH_TOOL } from '@nudge/shared';
import { checkSpoken } from './spoken-check';
import type { SpokenCheck } from './spoken-check';

const OUTSIDE_THEIR_DATA = new Set<string>([RESEARCH_TOOL, INDUSTRY_TOOL]);

// "S7-1500" said back would fire the grounding alert, being in the question and not the answer, while a number the rep said about an account stays checked
export function saidForTheLedger(tool: string, args: { asked?: string | null; subject?: string | null }, spoken: string): string {
  if (!OUTSIDE_THEIR_DATA.has(tool)) return spoken;
  return [spoken, args.asked, args.subject]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)
    .join(' ');
}

// in memory since a voice session is short, and bounded so neither a long session nor an abandoned one grows
const MAX_TURNS_PER_SESSION = 20;
const MAX_SESSIONS = 200;

interface Turn {
  at: number;
  figures: string[];
  said: string;
  // set once a spoken line has been checked against it, so a second tool answering the same question cannot push the first one out of reach
  spokenOver: boolean;
}

export interface LedgerVerdict extends SpokenCheck {
  checked: boolean;
}

@Injectable()
export class SpokenLedger {
  private readonly logger = new Logger('spoken-check');
  private readonly sessions = new Map<string, Turn[]>();

  // an empty result is recorded as a turn of its own, or the figures before it would still count as this turn's allowance
  serve(sessionId: string, figures: readonly string[], said = ''): void {
    const turns = this.sessions.get(sessionId) ?? [];
    turns.push({ at: Date.now(), figures: [...figures], said, spokenOver: false });
    this.sessions.set(sessionId, turns.slice(-MAX_TURNS_PER_SESSION));
    if (this.sessions.size > MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest !== undefined) this.sessions.delete(oldest);
    }
  }

  check(sessionId: string, spoken: string): LedgerVerdict {
    const turns = this.sessions.get(sessionId) ?? [];
    if (!turns.some((t) => t.figures.length > 0)) {
      return { checked: false, ok: true, matched: [], carried: [], unsupported: [] };
    }
    // a compound question calls two tools before one answer, and taking only the last of them would read every figure from the first as carried
    const since = turns.filter((t) => !t.spokenOver);
    // the model can say a second line off one tool call, so the latest stays within reach and does not fall behind the moment it is spoken over
    const current = since.length > 0 ? since : turns.slice(-1);
    const served = current.flatMap((t) => [...t.figures, t.said]);
    const earlier = turns.filter((t) => !current.includes(t)).flatMap((t) => [...t.figures, t.said]);
    const verdict = checkSpoken(spoken, served, earlier);
    for (const t of since) t.spokenOver = true;

    if (!verdict.ok) {
      this.logger.warn(
        JSON.stringify({
          sessionId,
          unsupported: verdict.unsupported,
          carried: verdict.carried,
          served,
          spoken: spoken.slice(0, 300),
        }),
      );
    }
    return { checked: true, ...verdict };
  }

  end(sessionId: string): void {
    this.sessions.delete(sessionId);
  }
}
