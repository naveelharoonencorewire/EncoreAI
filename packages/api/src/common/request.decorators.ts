import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PermissionScope } from '@nudge/shared';

export const CurrentScope = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): PermissionScope => ctx.switchToHttp().getRequest().scope,
);

export const CorrelationId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string => ctx.switchToHttp().getRequest().correlationId ?? randomUUID(),
);

export const ReceivedAt = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): number => ctx.switchToHttp().getRequest().receivedAt ?? Date.now(),
);
