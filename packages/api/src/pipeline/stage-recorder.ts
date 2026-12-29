import type { StageSpan } from '@nudge/shared';
import { reportProgress } from '../common/progress';

const STAGE_PROGRESS: Record<StageSpan['stage'], string> = {
  classify: 'Understanding your question',
  resolve: 'Finding the right account',
  permission: 'Checking which account data is available',
  tool: 'Reading your sales data',
  answer_gen: 'Writing your answer',
  validate: 'Checking the answer against its sources',
};

export interface FailedStage {
  stage: StageSpan['stage'];
  startedAt: number;
  durationMs: number;
}

// where an error was thrown, so the turn's last catch names the stage that failed and its running time, and a recovered failure leaves no span
const FAILED_AT = new WeakMap<object, FailedStage>();

export function failedStage(e: unknown): FailedStage | null {
  return typeof e === 'object' && e !== null ? (FAILED_AT.get(e) ?? null) : null;
}

// the kind of failure only, since a connection error names the host and the login and spans travel further than the log
export function failedDetail(e: unknown): string {
  return `failed with ${(e as Error)?.name ?? 'an error'}, the reason is in the server log`;
}

export interface StageRecorder {
  timed: <T>(stage: StageSpan['stage'], status: StageSpan['status'], fn: () => Promise<T> | T) => Promise<T>;
  mark: (stage: StageSpan['stage'], status: StageSpan['status'], detail?: string) => void;
  annotate: (detail: string) => void;
}

export function stageRecorder(spans: StageSpan[], correlationId: string): StageRecorder {
  const timed = async <T>(stage: StageSpan['stage'], status: StageSpan['status'], fn: () => Promise<T> | T): Promise<T> => {
    const t0 = Date.now();
    reportProgress(STAGE_PROGRESS[stage]);
    try {
      const r = await fn();
      spans.push({ correlationId, stage, durationMs: Date.now() - t0, status, startedAt: t0 });
      return r;
    } catch (e) {
      // a stage nested in another keeps the innermost stage that saw the failure
      if (typeof e === 'object' && e !== null && !FAILED_AT.has(e)) FAILED_AT.set(e, { stage, startedAt: t0, durationMs: Date.now() - t0 });
      throw e;
    }
  };

  const mark = (stage: StageSpan['stage'], status: StageSpan['status'], detail?: string): void => {
    reportProgress(STAGE_PROGRESS[stage]);
    spans.push({ correlationId, stage, durationMs: 0, status, detail, startedAt: Date.now() });
  };

  const annotate = (detail: string): void => {
    const last = spans[spans.length - 1];
    // nothing to annotate before the first stage reports, and throwing here would reach the rep as a data outage
    if (!last) return;
    // a stage is often noted more than once, and a later note must never wipe the reason an earlier one gave
    if (!last.detail) last.detail = detail;
    else if (!last.detail.split(' | ').includes(detail)) last.detail = `${last.detail} | ${detail}`;
  };

  return { timed, mark, annotate };
}
