import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../scripts/check-release.mjs', import.meta.url));
const run = (values: Record<string, string>) =>
  spawnSync(process.execPath, [script], {
    env: { ...process.env, VITE_API_BASE_URL: '', VITE_PRIVACY_POLICY_URL: '', VITE_SUPPORT_URL: '', ...values },
    encoding: 'utf8',
  });

describe('mobile release preflight', () => {
  it('rejects missing production configuration and placeholder hosts used in unsigned CI', () => {
    expect(run({}).status).toBe(1);
    const result = run({
      VITE_API_BASE_URL: 'https://build.invalid',
      VITE_PRIVACY_POLICY_URL: 'https://example.com/privacy',
      VITE_SUPPORT_URL: 'https://example.com/support',
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('VITE_API_BASE_URL');
  });
  it('accepts production URL shapes and rejects credentials and API paths', () => {
    const valid = {
      VITE_API_BASE_URL: 'https://nudge.datawhispers.com',
      VITE_PRIVACY_POLICY_URL: 'https://datawhispers.com/privacy',
      VITE_SUPPORT_URL: 'https://datawhispers.com/support',
    };
    expect(run(valid).status).toBe(0);
    expect(run({ ...valid, VITE_API_BASE_URL: `${valid.VITE_API_BASE_URL}/api` }).status).toBe(1);
    expect(run({ ...valid, VITE_API_BASE_URL: 'https://user:password@datawhispers.com' }).status).toBe(1);
  });
});
