import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { voiceEnabled, VoiceAccessGuard } from '../src/common/voice-access';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { AuthController } from '../src/auth/auth.controller';
import { EntityContext } from '../src/data/entity-context.service';
import { EntitySwitchPolicy } from '../src/auth/entity-switch';
import { SessionTokenVerifier } from '../src/auth/session-verifier';
import { SignInLimiter } from '../src/auth/sign-in.limiter';
import { scopeFromToken } from '../src/auth/permission';
import type { UserDirectory } from '../src/auth/user-directory';

afterEach(() => vi.unstubAllEnvs());

describe('server-controlled voice access', () => {
  it.each([
    [{}, false],
    [{ NUDGE_ENV: 'prod' }, true],
    [{ NUDGE_ENV: 'production' }, true],
    [{ NUDGE_ENV: 'local' }, false],
    [{ NUDGE_ENV: 'qa' }, false],
    [{ NUDGE_VOICE_ENABLED: 'on' }, true],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: 'on' }, true],
    [{ NUDGE_ENV: 'local', NUDGE_VOICE_ENABLED: 'on' }, true],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: 'off' }, false],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: 'false' }, false],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: 'typo' }, false],
    [{ NUDGE_ENV: 'prod', NUDGE_VOICE_ENABLED: 'on' }, true],
    [{ NUDGE_ENV: 'prod', NUDGE_VOICE_ENABLED: '' }, true],
    [{ NUDGE_ENV: 'prod', NUDGE_VOICE_ENABLED: '  ' }, true],
    [{ NUDGE_ENV: 'prod', NUDGE_VOICE_ENABLED: 'off' }, false],
    [{ NUDGE_ENV: 'prod', NUDGE_VOICE_ENABLED: 'typo' }, false],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: '' }, false],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: '  ' }, false],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: 'true' }, false],
    [{ NUDGE_ENV: 'qa', NUDGE_VOICE_ENABLED: 'ON' }, false],
  ])('enables production by default and respects explicit flags: %j => %s', (env, expected) => {
    expect(voiceEnabled(env)).toBe(expected);
  });

  it('guards the entire realtime controller, including reader and future routes', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, RealtimeController)).toContain(VoiceAccessGuard);
  });

  it.each(['local', 'qa'])('refuses realtime access when it defaults off in %s', (environment) => {
    vi.stubEnv('NUDGE_ENV', environment);
    vi.stubEnv('NUDGE_VOICE_ENABLED', '');
    expect(() => new VoiceAccessGuard().canActivate()).toThrow('Voice is disabled on this server.');
  });

  it('allows production without an override and honors an explicit shutdown', () => {
    vi.stubEnv('NUDGE_ENV', 'prod');
    vi.stubEnv('NUDGE_VOICE_ENABLED', '');
    expect(new VoiceAccessGuard().canActivate()).toBe(true);
    vi.stubEnv('NUDGE_VOICE_ENABLED', 'off');
    expect(() => new VoiceAccessGuard().canActivate()).toThrow('Voice is disabled on this server.');
  });

  it('requires QA to opt in and honors an explicit shutdown', () => {
    vi.stubEnv('NUDGE_ENV', 'qa');
    vi.stubEnv('NUDGE_VOICE_ENABLED', '');
    expect(() => new VoiceAccessGuard().canActivate()).toThrow();
    vi.stubEnv('NUDGE_VOICE_ENABLED', 'on');
    expect(new VoiceAccessGuard().canActivate()).toBe(true);
    vi.stubEnv('NUDGE_VOICE_ENABLED', 'off');
    expect(() => new VoiceAccessGuard().canActivate()).toThrow();
  });

  it.each([
    ['prod', '', true, 'test-key', 'gpt-live-1'],
    ['prod', 'off', false, 'test-key', 'gpt-live-1'],
    ['qa', '', false, 'test-key', 'gpt-live-1'],
    ['qa', 'on', true, 'test-key', 'gpt-live-1'],
    ['qa', 'off', false, 'test-key', 'gpt-live-1'],
    ['local', 'on', true, '', 'gpt-realtime-2.1'],
  ] as const)('returns the same policy in sign-in and resumed sessions (%s, %s)', async (environment, configured, expected, key, model) => {
    vi.stubEnv('NUDGE_ENV', environment);
    vi.stubEnv('NUDGE_VOICE_ENABLED', configured);
    vi.stubEnv('OPENAI_API_KEY', key);
    const scope = scopeFromToken('dana');
    const directory: UserDirectory = {
      name: 'fixture',
      authenticate: async () => ({
        userId: -1,
        username: 'dana',
        displayName: scope.displayName,
        roles: scope.roles,
        directory: 'fixture',
      }),
      scopeFor: async () => scope,
    };
    const c = new AuthController(
      directory,
      'test-secret',
      new SessionTokenVerifier(directory, 'test-secret'),
      new EntityContext(0),
      new SignInLimiter(),
      new EntitySwitchPolicy([]),
    );
    const signed = await c.signIn({ username: 'dana', password: 'fixture' }, { ip: '127.0.0.1' });
    expect(signed.user.voiceEnabled).toBe(expected);
    expect(signed.user.voiceModel).toBe(model);
    const resumed = await c.session(scope, { headers: { authorization: signed.token } });
    expect(resumed.voiceEnabled).toBe(signed.user.voiceEnabled);
    expect(resumed.voiceModel).toBe(model);
  });
});
