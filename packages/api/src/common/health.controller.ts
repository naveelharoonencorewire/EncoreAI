import { Controller, Get, Inject, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { THREAD_REPOSITORY } from '../conversation/thread.repository';
import type { ThreadRepository } from '../conversation/thread.repository';
import { BUILD_INFO, uptimeSeconds } from './build-info';
import { Public } from '../auth/public.decorator';
import { DATA_PROVIDER } from '../data/data-provider';
import type { NudgeDataProvider } from '../data/data-provider';
import { GroundingMonitor } from './grounding.monitor';
import type { GroundingHealth } from './grounding.monitor';
import { TradeFigureMonitor } from './trade-figures.monitor';
import type { TradeFigureHealth } from './trade-figures.monitor';

export interface Liveness {
  ok: true;
  commit: string;
  builtAt: string;
  environment: string;
  uptimeSeconds: number;
}

export interface Readiness {
  ready: boolean;
  // named but never described, so a probe result never carries a connection string or a login
  checks: Record<string, 'ok' | 'failed'>;
}

// public, and each check reaches the database, so one answer serves every probe for a few seconds
export const READY_CACHE_MS = 5_000;

@Controller('api')
export class HealthController {
  private readonly logger = new Logger('health');
  private readiness: { at: number; result: Promise<Readiness> } | null = null;
  now: () => number = () => Date.now();

  constructor(
    @Inject(DATA_PROVIDER) private readonly data: NudgeDataProvider,
    private readonly grounding: GroundingMonitor,
    private readonly tradeFigures: TradeFigureMonitor = new TradeFigureMonitor(false),
    @Optional() @Inject(THREAD_REPOSITORY) private readonly threads?: ThreadRepository,
  ) {}

  @Get('health')
  @Public()
  health(): Liveness {
    return {
      ok: true,
      commit: BUILD_INFO.commit,
      builtAt: BUILD_INFO.builtAt,
      environment: BUILD_INFO.environment,
      uptimeSeconds: uptimeSeconds(),
    };
  }

  @Get('ready')
  @Public()
  async ready(): Promise<Readiness> {
    const at = this.now();
    if (!this.readiness || at - this.readiness.at >= READY_CACHE_MS) this.readiness = { at, result: this.check() };
    const result = await this.readiness.result;
    // a 200 with ready false reads as healthy to every load balancer ever written
    if (!result.ready) throw new ServiceUnavailableException(result);
    return result;
  }

  private async check(): Promise<Readiness> {
    const checks: Readiness['checks'] = {};
    try {
      await this.data.ping();
      checks.data = 'ok';
    } catch (err) {
      checks.data = 'failed';
      // the reason goes to the log and never to the caller, since a connection error names the host and the login
      this.logger.error(`readiness failed: ${(err as Error).message}`);
    }
    if (this.threads?.verify) {
      try {
        await this.threads.verify();
        checks.threads = 'ok';
      } catch (err) {
        checks.threads = 'failed';
        this.logger.error(`readiness failed: ${(err as Error).message}`);
      }
    }
    return { ready: Object.values(checks).every((v) => v === 'ok'), checks };
  }

  // naming no rep, no account and no figure, so it is safe to scrape without a token
  @Get('metrics')
  @Public()
  metrics(): { uptimeSeconds: number; commit: string; spokenFigures: GroundingHealth; tradeFigures: TradeFigureHealth } {
    return {
      uptimeSeconds: uptimeSeconds(),
      commit: BUILD_INFO.commit,
      spokenFigures: this.grounding.health(),
      tradeFigures: this.tradeFigures.health(),
    };
  }
}
