import { Body, Controller, Get, Headers, Inject, Post, UseGuards } from '@nestjs/common';
import type { PermissionScope, VoiceLabConfig, VoiceLabSessionRequest, VoiceLabSessionResponse } from '@nudge/shared';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentScope } from '../common/request.decorators';
import { VOICE_LAB } from './voice-lab.service';
import type { VoiceLab } from './voice-lab.service';

// off unless NUDGE_VOICE_LAB is on or names the host the request came in on
@Controller('api/voice-lab')
export class VoiceLabController {
  constructor(@Inject(VOICE_LAB) private readonly lab: VoiceLab) {}

  @Get()
  @UseGuards(AuthGuard)
  config(@CurrentScope() scope: PermissionScope, @Headers('host') host?: string): VoiceLabConfig {
    return this.lab.config(scope, host);
  }

  @Post('session')
  @UseGuards(AuthGuard)
  session(
    @CurrentScope() scope: PermissionScope,
    @Body() body: VoiceLabSessionRequest,
    @Headers('host') host?: string,
  ): Promise<VoiceLabSessionResponse> {
    return this.lab.session(scope, body, host);
  }
}
