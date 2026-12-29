export type Stage = 'classify' | 'resolve' | 'permission' | 'tool' | 'answer_gen' | 'validate';

export type StageStatus = 'ok' | 'clarify' | 'refused' | 'error' | 'fallback';

export interface StageSpan {
  correlationId: string;
  stage: Stage;
  durationMs: number;
  status: StageStatus;
  detail?: string;
  // optional because older callers did not set it, but without it the stages are laid end to end and the gaps vanish
  startedAt?: number;
}
