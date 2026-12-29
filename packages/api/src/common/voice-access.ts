import { ForbiddenException, Injectable } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';
import { setting } from './setting';

// production offers voice by default, other environments opt in, and an explicit off always wins
export function voiceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const environment = setting('NUDGE_ENV', 'local', env);
  const fallback = environment === 'prod' || environment === 'production' ? 'on' : 'off';
  return setting('NUDGE_VOICE_ENABLED', fallback, env) === 'on';
}

@Injectable()
export class VoiceAccessGuard implements CanActivate {
  canActivate(): boolean {
    if (!voiceEnabled()) throw new ForbiddenException('Voice is disabled on this server.');
    return true;
  }
}
