import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

interface CorrelatedRequest {
  headers: Record<string, string | string[] | undefined>;
  correlationId?: string;
  receivedAt?: number;
}
interface CorrelatedResponse {
  setHeader(name: string, value: string): void;
}

@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  use(req: CorrelatedRequest, res: CorrelatedResponse, next: () => void): void {
    // taken before the guard loads the scope, so a turn's total includes the sign-in check and the scope read
    req.receivedAt = Date.now();
    const incoming = req.headers['x-correlation-id'];
    const id = (Array.isArray(incoming) ? incoming[0] : incoming) || randomUUID();
    req.correlationId = id;
    res.setHeader('x-correlation-id', id);
    next();
  }
}
