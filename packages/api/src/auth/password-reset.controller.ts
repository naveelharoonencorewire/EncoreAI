import { BadRequestException, Body, Controller, HttpCode, HttpException, HttpStatus, Post, Req } from '@nestjs/common';
import { PASSWORD_RESET_SENT } from '@nudge/shared';
import type { PasswordResetCompleteRequest, PasswordResetRequest } from '@nudge/shared';
import { PasswordResetService } from './password-reset.service';
import { Public } from './public.decorator';
import { SignInLimiter } from './sign-in.limiter';

@Controller('api/auth')
export class PasswordResetController {
  // limits are per API process, so several replicas would each count their own
  private readonly byCaller = new SignInLimiter();
  private readonly byEmail = new SignInLimiter(3);
  private readonly resetsByCaller = new SignInLimiter(10);

  constructor(private readonly resets: PasswordResetService) {}

  @Post('forgot-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  async request(
    @Body() body: PasswordResetRequest,
    @Req() req: { ip?: string; socket?: { remoteAddress?: string } },
  ): Promise<{ message: string }> {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Please enter a valid email address.');
    }
    const caller = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    if (!this.byCaller.begin('', caller)) {
      throw new HttpException('Too many requests. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
    try {
      // a limit per email stops several callers flooding one inbox, and doesn't reveal whether the address exists
      if (!this.byEmail.begin('', email)) return { message: PASSWORD_RESET_SENT };
      try {
        await this.resets.request(email);
      } finally {
        this.byEmail.fail('', email);
        this.byEmail.end('', email);
      }
      return { message: PASSWORD_RESET_SENT };
    } finally {
      this.byCaller.fail('', caller);
      this.byCaller.end('', caller);
    }
  }

  @Post('reset-password/check')
  @Public()
  @HttpCode(HttpStatus.OK)
  check(@Body() body: { token: string }, @Req() req: { ip?: string; socket?: { remoteAddress?: string } }): Promise<{ ok: true }> {
    return this.resetAttempt(req, () => this.resets.check(body?.token));
  }

  @Post('reset-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  complete(
    @Body() body: PasswordResetCompleteRequest,
    @Req() req: { ip?: string; socket?: { remoteAddress?: string } },
  ): Promise<{ ok: true }> {
    return this.resetAttempt(req, () => this.resets.complete(body));
  }

  private async resetAttempt(req: { ip?: string; socket?: { remoteAddress?: string } }, work: () => Promise<void>): Promise<{ ok: true }> {
    const caller = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    if (!this.resetsByCaller.begin('', caller))
      throw new HttpException('Too many requests. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
    try {
      await work();
      return { ok: true };
    } finally {
      this.resetsByCaller.fail('', caller);
      this.resetsByCaller.end('', caller);
    }
  }
}
