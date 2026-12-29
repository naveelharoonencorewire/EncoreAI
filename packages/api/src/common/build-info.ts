import { setting } from './setting';

// stamped by the build, because the running container has no git repository to read
export const BUILD_INFO = {
  commit: setting('NUDGE_COMMIT', 'unknown'),
  builtAt: setting('NUDGE_BUILT_AT', 'unknown'),
  environment: setting('NUDGE_ENV', 'local'),
} as const;

const startedAt = Date.now();

export function uptimeSeconds(): number {
  return Math.round((Date.now() - startedAt) / 1000);
}
