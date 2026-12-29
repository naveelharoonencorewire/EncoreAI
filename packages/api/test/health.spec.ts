import { describe, it, expect } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HealthController } from '../src/common/health.controller';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { MOCK_USERS } from '../src/auth/permission';
import { corsOrigins } from '../src/common/cors';
import type { NudgeDataProvider } from '../src/data/data-provider';

class Unreachable extends MockDataProvider {
  async ping(): Promise<boolean> {
    throw new Error('Failed to connect to db.internal:1433');
  }
}

describe('liveness says the process is up and nothing else', () => {
  it('carries what is deployed, so an incident does not start by working that out', () => {
    const r = new HealthController(new MockDataProvider(), new GroundingMonitor()).health();
    expect(r.ok).toBe(true);
    expect(r.commit).toBeTruthy();
    expect(r.environment).toBeTruthy();
    expect(r.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  it('names no user to anyone who asks', () => {
    // a list of valid logins handed out unauthenticated is, with a mock verifier, the whole login system
    const body = JSON.stringify(new HealthController(new MockDataProvider(), new GroundingMonitor()).health());
    for (const u of MOCK_USERS) expect(body).not.toContain(u);
  });
});

describe('readiness says whether it can actually answer', () => {
  it('is ready when the data layer answers', async () => {
    const r = await new HealthController(new MockDataProvider(), new GroundingMonitor()).ready();
    expect(r.ready).toBe(true);
    expect(r.checks.data).toBe('ok');
  });

  it('fails loudly rather than returning a healthy looking body', async () => {
    // a 200 carrying ready false reads as healthy to every load balancer ever written
    const c = new HealthController(new Unreachable() as NudgeDataProvider, new GroundingMonitor());
    await expect(c.ready()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('never puts the host or the login in what it returns', async () => {
    const c = new HealthController(new Unreachable() as NudgeDataProvider, new GroundingMonitor());
    await c.ready().catch((e: ServiceUnavailableException) => {
      expect(JSON.stringify(e.getResponse())).not.toContain('db.internal');
    });
  });
});

describe('cors is an allowlist rather than everyone', () => {
  it('allows nobody by default, so an unset variable is the safe case', () => {
    expect(corsOrigins(undefined)).toEqual([]);
    expect(corsOrigins('')).toEqual([]);
  });

  it('reads a comma separated list and ignores the spacing', () => {
    expect(corsOrigins('https://a.example, https://b.example')).toEqual(['https://a.example', 'https://b.example']);
  });
});

describe('continuous integration actually runs', () => {
  it('triggers on the branch this repository uses', () => {
    // pinned to main while the branch is master, no push would ever run the suite
    const yml = readFileSync(resolve(__dirname, '../../../.github/workflows/ci.yml'), 'utf8');
    expect(yml).toContain('branches: [master]');
  });
});

describe('the example environment file matches the code', () => {
  const env = readFileSync(resolve(__dirname, '../../../.env.example'), 'utf8');

  it('documents no setting that nothing reads', () => {
    // such as Windows authentication, which nothing implements
    expect(env).not.toContain('NUDGE_SQL_TRUSTED');
  });

  it('documents the pool, cors and commit settings', () => {
    for (const key of ['NUDGE_SQL_POOL_MAX', 'NUDGE_CORS_ORIGINS', 'NUDGE_COMMIT']) {
      expect(env).toContain(key);
    }
  });
});

// compose lists what it forwards and does not pass the environment through, so a setting it omits is absent in the container
describe('the compose file forwards every setting the API reads', () => {
  // set as ENV in the image, so the container holds them whether compose names them or not
  const BAKED_IN = ['NUDGE_COMMIT', 'NUDGE_BUILT_AT', 'NUDGE_WEB_DIR'];

  function settingsRead(dir: string): string[] {
    const found = new Set<string>();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        for (const key of settingsRead(path)) found.add(key);
        continue;
      }
      if (!entry.name.endsWith('.ts')) continue;
      for (const m of readFileSync(path, 'utf8').matchAll(
        /env(?:\.|\[')(NUDGE_[A-Z_]+|OPENAI_[A-Z_]+|LANGSMITH_[A-Z_]+|SENDGRID_[A-Z_]+)/g,
      )) {
        found.add(m[1]);
      }
    }
    return [...found];
  }

  it('names each one, or the container runs without it and says nothing', () => {
    const compose = readFileSync(resolve(__dirname, '../../../docker-compose.yml'), 'utf8');
    const missing = settingsRead(resolve(__dirname, '../src'))
      .filter((key) => !BAKED_IN.includes(key))
      .filter((key) => !compose.includes(`${key}:`));
    // the signing key comes first, since without it every restart signs every rep out with no error
    expect(missing).toEqual([]);
  });
});

describe('the compose file publishes the API', () => {
  it('on this machine alone unless told otherwise, as the runbook binds it', () => {
    const compose = readFileSync(resolve(__dirname, '../../../docker-compose.yml'), 'utf8');
    const port = /ports:\s*\n\s*-\s*'([^']+)'/.exec(compose)?.[1] ?? '';
    // plain HTTP on every interface puts the sign-in on the local network with nothing in front of it
    expect(port).toMatch(/^\$\{NUDGE_BIND:-127\.0\.0\.1\}:/);
  });
});
