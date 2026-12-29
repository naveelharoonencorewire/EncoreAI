import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type sql from 'mssql';
import { PASSWORD_RESET_SENT, PASSWORD_RESET_UNAVAILABLE } from '@nudge/shared';
import { PasswordResetController } from '../src/auth/password-reset.controller';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { SqlUserDirectory } from '../src/auth/sql-user-directory';
import { verifyResetToken } from '../src/auth/password-reset-token';

const recipient = { user_id: 42, user_nm: 'Test Rep', username: 'rep@example.test', password: 'old-stored-password' };
const cfg = { server: 'unused', database: 'unused', user: 'unused', password: 'unused' };
const TEMPLATE_ID = 'd-00000000000000000000000000000042';
const RESET_CONFIG = {
  apiKey: 'test-key',
  templateId: TEMPLATE_ID,
  publicUrl: 'https://nudge.example.test',
  secret: 'a-long-fixture-reset-secret',
};

function setup(rows: (typeof recipient)[] = [recipient], apiKey: string | undefined = 'test-key', templateId = TEMPLATE_ID) {
  const query = vi.fn().mockResolvedValue({ recordset: rows });
  const input = vi.fn().mockReturnThis();
  const pool = { connected: true, request: () => ({ input, query }), close: vi.fn() };
  const directory = new SqlUserDirectory(cfg, pool as unknown as sql.ConnectionPool);
  const service = new PasswordResetService(directory, { ...RESET_CONFIG, apiKey, templateId });
  return { controller: new PasswordResetController(service), service, directory, query, input, pool };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 20));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('requesting a Nudge reset email', () => {
  it('reads an active user with a bound email and sends a signed reset URL to their stored address', async () => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', send);
    const { controller, input, query } = setup([recipient], 'test-key', ` ${TEMPLATE_ID} `);
    expect(await controller.request({ email: '  REP@example.test  ' }, { ip: 'caller' })).toEqual({ message: PASSWORD_RESET_SENT });
    expect(input).toHaveBeenCalledWith('email', expect.anything(), 'rep@example.test');
    expect(query.mock.calls[0][0]).toContain('WHERE username = @email AND active_ind = 1');
    expect(query.mock.calls[0][0]).not.toMatch(/UPDATE|INSERT|DELETE/i);
    const [url, options] = send.mock.calls[0];
    expect(url).toBe('https://api.sendgrid.com/v3/mail/send');
    expect(options.headers.authorization).toBe('Bearer test-key');
    expect(options.redirect).toBe('error');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    const message = JSON.parse(options.body);
    const resetUrl = new URL(message.personalizations[0].dynamic_template_data.reset_url);
    expect(resetUrl.origin).toBe(RESET_CONFIG.publicUrl);
    expect(resetUrl.pathname).toBe('/reset-password');
    expect(resetUrl.search).toBe('');
    const token = new URLSearchParams(resetUrl.hash.slice(1)).get('token')!;
    expect(verifyResetToken(token, recipient.password, RESET_CONFIG.secret, RESET_CONFIG.publicUrl)).toBe(true);
    expect(options.body).not.toContain(recipient.password);
    expect(message).toEqual({
      from: { email: 'noreply.datawhispers@idea4industry.com' },
      subject: 'Reset your Nudge password',
      personalizations: [{ to: [{ email: recipient.username }], dynamic_template_data: { user: 'Test Rep', reset_url: resetUrl.href } }],
      template_id: TEMPLATE_ID,
      tracking_settings: { click_tracking: { enable: false, enable_text: false } },
    });
  });

  it('uses a configured sender so it can be replaced without changing code', async () => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', send);
    const { directory } = setup();
    await new PasswordResetService(directory, { ...RESET_CONFIG, fromEmail: ' nudge@example.test ' }).request(recipient.username);
    expect(JSON.parse(send.mock.calls[0][1].body).from.email).toBe('nudge@example.test');
  });

  it('limits link checks and submissions together, including simultaneous work', async () => {
    const { controller, service } = setup();
    let finish!: () => void;
    vi.spyOn(service, 'check').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const pending = controller.check({ token: 'fixture' }, { ip: 'caller' });
    vi.spyOn(service, 'complete').mockResolvedValue();
    for (let i = 0; i < 9; i++)
      await controller.complete({ token: 'fixture', newPassword: 'fixture', confirmPassword: 'fixture' }, { ip: 'caller' });
    await expect(controller.check({ token: 'fixture' }, { ip: 'caller' })).rejects.toMatchObject({ status: 429 });
    finish();
    await pending;
  });

  it('returns the same message for an unknown or inactive email without sending anything', async () => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    expect(await setup([]).controller.request({ email: 'unknown@example.test' }, {})).toEqual({ message: PASSWORD_RESET_SENT });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {},
    { email: 42 },
    { email: '' },
    { email: 'not-an-email' },
    { email: 'a@b.test\r\nBcc: x@y.test' },
    { email: `${'a'.repeat(250)}@b.test` },
  ])('rejects malformed input before lookup: %j', async (body) => {
    const { controller, query } = setup();
    await expect(controller.request(body as never, {})).rejects.toThrow('Please enter a valid email address.');
    expect(query).not.toHaveBeenCalled();
  });

  it('does not claim success when configuration is missing', async () => {
    const { service, query } = setup([], '');
    await expect(service.request('rep@example.test')).rejects.toThrow(PASSWORD_RESET_UNAVAILABLE);
    await expect(new PasswordResetService(null, RESET_CONFIG).request('rep@example.test')).rejects.toThrow(PASSWORD_RESET_UNAVAILABLE);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '   '])('requires a configured template before lookup or sending: %j', async (templateId) => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    const { directory, query } = setup();
    const service = new PasswordResetService(directory, { ...RESET_CONFIG, templateId });
    await expect(service.request('rep@example.test')).rejects.toThrow(PASSWORD_RESET_UNAVAILABLE);
    expect(query).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([400, 401, 429, 500])('logs SendGrid HTTP %s without returning it or logging its body', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('private provider details', { status })));
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    expect(await setup().controller.request({ email: 'rep@example.test' }, {})).toEqual({ message: PASSWORD_RESET_SENT });
    await flush();
    expect(log).toHaveBeenCalledWith(`Password reset email was rejected by SendGrid (HTTP ${status})`);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/test-key|rep@example.test|private provider details/);
  });

  it('answers a lookup failure with 503 and logs a network failure, without exposing exception details', async () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const { service, query } = setup();
    query.mockRejectedValueOnce(new Error('private SQL details'));
    await expect(service.request('rep@example.test')).rejects.toThrow(PASSWORD_RESET_UNAVAILABLE);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('private network details')));
    await expect(service.request('rep@example.test')).resolves.toBeUndefined();
    await flush();
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
  });

  it('answers a registered email like an unknown one without waiting for the send, and a send that throws is not unhandled', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const unknown = await setup([]).controller.request({ email: 'unknown@example.test' }, { ip: 'a' });
    let fail!: (reason: Error) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(
        new Promise((_, reject) => {
          fail = reject;
        }),
      ),
    );
    const registered = await Promise.race([
      setup().controller.request({ email: 'rep@example.test' }, { ip: 'b' }),
      new Promise((resolve) => setTimeout(() => resolve('waited on the send'), 200)),
    ]);
    expect(registered).toEqual(unknown);
    fail(new Error('private network details'));
    await flush();
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
  });

  it('limits one caller even when they change emails and counts concurrent requests immediately', async () => {
    const { service, controller } = setup();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    vi.spyOn(service, 'request').mockReturnValue(pending);
    const requests = Array.from({ length: 5 }, (_, i) => controller.request({ email: `rep${i}@example.test` }, { ip: 'caller' }));
    await expect(controller.request({ email: 'other@example.test' }, { ip: 'caller' })).rejects.toMatchObject({ status: 429 });
    finish();
    await Promise.all(requests);
    await expect(controller.request({ email: 'other@example.test' }, { ip: 'caller' })).rejects.toMatchObject({ status: 429 });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 15 * 60 * 1000 + 1);
    await expect(controller.request({ email: 'other@example.test' }, { ip: 'caller' })).resolves.toEqual({ message: PASSWORD_RESET_SENT });
  });

  it('limits a single inbox across different callers, including case changes', async () => {
    const { service, controller } = setup();
    const send = vi.spyOn(service, 'request').mockResolvedValue();
    for (let i = 0; i < 6; i++) {
      expect(await controller.request({ email: i % 2 ? 'REP@example.test' : 'rep@example.test' }, { ip: `caller${i}` })).toEqual({
        message: PASSWORD_RESET_SENT,
      });
    }
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('closes its lookup pool on shutdown', async () => {
    const { service, pool } = setup();
    await service.onModuleDestroy();
    expect(pool.close).toHaveBeenCalledOnce();
  });
});
