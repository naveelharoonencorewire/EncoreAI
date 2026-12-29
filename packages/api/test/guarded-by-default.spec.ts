import { describe, it, expect } from 'vitest';
import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { APP_GUARD } from '@nestjs/core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuthGuard } from '../src/auth/auth.guard';
import { PUBLIC_ROUTE } from '../src/auth/public.decorator';
import { AuthController } from '../src/auth/auth.controller';
import { PasswordResetController } from '../src/auth/password-reset.controller';
import { HealthController } from '../src/common/health.controller';
import { ConversationController } from '../src/conversation/conversation.controller';
import { FeedbackController } from '../src/feedback/feedback.controller';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { WebController } from '../src/web/web.controller';

// a route is signed in unless it says otherwise, so one added later starts closed

function context(handler: object, cls: object, headers: Record<string, string> = {}): never {
  return {
    getHandler: () => handler,
    getClass: () => cls,
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as never;
}

const CONTROLLERS = [
  AuthController,
  PasswordResetController,
  HealthController,
  ConversationController,
  FeedbackController,
  RealtimeController,
  WebController,
];

function publicRoutes(): string[] {
  const out: string[] = [];
  for (const cls of CONTROLLERS) {
    for (const name of Object.getOwnPropertyNames(cls.prototype)) {
      const handler = (cls.prototype as unknown as Record<string, unknown>)[name];
      if (typeof handler !== 'function' || Reflect.getMetadata('path', handler) === undefined) continue;
      if (Reflect.getMetadata(PUBLIC_ROUTE, handler) || Reflect.getMetadata(PUBLIC_ROUTE, cls)) out.push(`${cls.name}.${name}`);
    }
  }
  return out.sort();
}

describe('every route is signed in unless it says otherwise', () => {
  it('refuses a route with no marker when there is no token', async () => {
    const guard = new AuthGuard({ verify: async () => null }, new Reflector());
    class Anything {
      route(): void {}
    }
    await expect(guard.canActivate(context(Anything.prototype.route, Anything))).rejects.toThrow();
  });

  it('lets a public route through with no token', async () => {
    const guard = new AuthGuard({ verify: async () => null }, new Reflector());
    await expect(guard.canActivate(context(HealthController.prototype.health, HealthController))).resolves.toBe(true);
  });

  it('opens only these routes, so making another public is a decision and not an omission', () => {
    expect(publicRoutes()).toEqual([
      'AuthController.signIn',
      'AuthController.signOut',
      'AuthController.support',
      'ConversationController.entities',
      'HealthController.health',
      'HealthController.metrics',
      'HealthController.ready',
      'PasswordResetController.check',
      'PasswordResetController.complete',
      'PasswordResetController.request',
      'WebController.serve',
    ]);
  });

  it('is registered for the whole app', () => {
    const module = readFileSync(resolve(__dirname, '../src/app.module.ts'), 'utf8');
    expect(module).toMatch(/provide:\s*APP_GUARD,\s*useExisting:\s*AuthGuard/);
    expect(APP_GUARD).toBeDefined();
  });
});
