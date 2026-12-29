import { BadRequestException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PASSWORD_RESET_INVALID, PASSWORD_RESET_MIN_LENGTH, PASSWORD_RESET_UNAVAILABLE } from '@nudge/shared';
import type { PasswordResetCompleteRequest } from '@nudge/shared';
import { hashPassword, verifyPassword } from './password';
import { makeResetToken, resetClaims, resetOrigin, verifyResetToken } from './password-reset-token';
import { SqlUserDirectory } from './sql-user-directory';
import type { PasswordResetRecipient } from './sql-user-directory';
import type { SessionTokenVerifier } from './session-verifier';
import { SQL_DIRECTORY } from './user-directory';

export interface PasswordResetConfig {
  apiKey?: string;
  templateId?: string;
  publicUrl?: string;
  fromEmail?: string;
  secret: string;
}

export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly directory: SqlUserDirectory | null,
    private readonly config: PasswordResetConfig,
    private readonly verifier?: Pick<SessionTokenVerifier, 'forgetUser'>,
  ) {}

  async request(email: string): Promise<void> {
    const { directory, origin, secret } = this.settings();
    const templateId = this.config.templateId?.trim();
    if (!this.config.apiKey?.trim() || !templateId) throw new ServiceUnavailableException(PASSWORD_RESET_UNAVAILABLE);
    try {
      const user = await directory.passwordResetRecipient(email);
      if (!user) return;
      const token = makeResetToken(Number(user.user_id), user.password, secret, origin);
      const resetUrl = new URL('/reset-password', origin);
      // a fragment doesn't reach HTTP access logs or Referer headers
      resetUrl.hash = new URLSearchParams({ token }).toString();
      // the send is not awaited, so a registered email answers as fast and as plainly as an unknown one
      void this.send(user, resetUrl.href, templateId).catch(() => {
        // provider bodies and exceptions can carry credentials or recipient details, so neither is logged
        this.logger.error('Password reset email delivery failed');
      });
    } catch {
      this.logger.error('Password reset lookup failed');
      throw new ServiceUnavailableException(PASSWORD_RESET_UNAVAILABLE);
    }
  }

  private async send(user: PasswordResetRecipient, resetUrl: string, templateId: string): Promise<void> {
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${this.config.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: { email: this.config.fromEmail?.trim() || 'noreply.datawhispers@idea4industry.com' },
        subject: 'Reset your Nudge password',
        personalizations: [{ to: [{ email: user.username }], dynamic_template_data: { user: user.user_nm, reset_url: resetUrl } }],
        template_id: templateId,
        tracking_settings: { click_tracking: { enable: false, enable_text: false } },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if (response.status !== 202) {
      this.logger.error(`Password reset email was rejected by SendGrid (HTTP ${response.status})`);
    }
  }

  async check(token: unknown): Promise<void> {
    await this.userForToken(token);
  }

  async complete(body: PasswordResetCompleteRequest): Promise<void> {
    const password = typeof body?.newPassword === 'string' ? body.newPassword : '';
    if (password.length < PASSWORD_RESET_MIN_LENGTH) {
      throw new BadRequestException(`Use at least ${PASSWORD_RESET_MIN_LENGTH} characters.`);
    }
    if (password !== body?.confirmPassword) throw new BadRequestException('The passwords do not match.');
    const user = await this.userForToken(body?.token);
    try {
      if (await verifyPassword(user.password, password))
        throw new BadRequestException('Choose a password different from your current password.');
      const stored = await hashPassword(password);
      if (!(await this.directory!.resetPassword(Number(user.user_id), user.password, stored))) {
        throw new BadRequestException(PASSWORD_RESET_INVALID);
      }
      this.verifier?.forgetUser(Number(user.user_id), SQL_DIRECTORY);
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.logger.error('Password reset update failed');
      throw new ServiceUnavailableException(PASSWORD_RESET_UNAVAILABLE);
    }
  }

  private settings(): { directory: SqlUserDirectory; origin: string; secret: string } {
    const origin = resetOrigin(this.config.publicUrl);
    if (!this.directory || !origin || !this.config.secret || this.config.secret.length < 16) {
      throw new ServiceUnavailableException(PASSWORD_RESET_UNAVAILABLE);
    }
    return { directory: this.directory, origin, secret: this.config.secret };
  }

  private async userForToken(token: unknown): Promise<PasswordResetRecipient> {
    const { directory, origin, secret } = this.settings();
    const claims = resetClaims(token, origin);
    if (!claims || typeof token !== 'string') throw new BadRequestException(PASSWORD_RESET_INVALID);
    let user: PasswordResetRecipient | null;
    try {
      user = await directory.passwordResetUser(claims.userId);
    } catch {
      this.logger.error('Password reset identity lookup failed');
      throw new ServiceUnavailableException(PASSWORD_RESET_UNAVAILABLE);
    }
    if (!user || !verifyResetToken(token, user.password, secret, origin)) throw new BadRequestException(PASSWORD_RESET_INVALID);
    return user;
  }

  async onModuleDestroy(): Promise<void> {
    await this.directory?.close();
  }
}
