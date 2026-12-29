import { Injectable, Logger } from '@nestjs/common';

export interface GroundingHealth {
  checked: number;
  unsupported: number;
  // null when nothing has been checked, since a zero would claim a clean bill of health that no data supports
  unsupportedRate: number | null;
  alerting: boolean;
  windowMinutes: number;
  // counted from when this process started, over no window, and held in memory so a restart zeroes them
  checkedTotal: number;
  unsupportedTotal: number;
}

// one failure in one check is a rate of 100% and says nothing, so a breach needs a floor under it
export const MIN_SAMPLE = 20;
export const DEFAULT_THRESHOLD = 0.05;
export const WINDOW_MS = 60 * 60 * 1000;

interface Checked {
  at: number;
  ok: boolean;
}

@Injectable()
export class GroundingMonitor {
  private readonly logger = new Logger('grounding');
  now: () => number = () => Date.now();
  private events: Checked[] = [];
  private checkedTotal = 0;
  private unsupportedTotal = 0;
  private alertingSince: number | null = null;

  constructor(
    private readonly threshold: number = DEFAULT_THRESHOLD,
    private readonly minSample: number = MIN_SAMPLE,
  ) {}

  record(ok: boolean): void {
    const at = this.now();
    this.events.push({ at, ok });
    this.checkedTotal += 1;
    if (!ok) this.unsupportedTotal += 1;
    this.prune(at);
    this.announce();
  }

  health(): GroundingHealth {
    this.prune(this.now());
    const checked = this.events.length;
    const unsupported = this.events.filter((e) => !e.ok).length;
    return {
      checked,
      unsupported,
      unsupportedRate: checked === 0 ? null : unsupported / checked,
      alerting: this.breached(),
      windowMinutes: WINDOW_MS / 60_000,
      checkedTotal: this.checkedTotal,
      unsupportedTotal: this.unsupportedTotal,
    };
  }

  private breached(): boolean {
    if (this.events.length < this.minSample) return false;
    return this.events.filter((e) => !e.ok).length / this.events.length > this.threshold;
  }

  private announce(): void {
    const breached = this.breached();
    if (breached && this.alertingSince === null) {
      this.alertingSince = this.now();
      const { unsupported, checked } = this.health();
      this.logger.error(
        `GROUNDING ALERT: ${unsupported} of ${checked} spoken lines in the last hour carried a figure traced to nothing served`,
      );
    }
    if (!breached && this.alertingSince !== null) {
      this.alertingSince = null;
      this.logger.log('grounding recovered, spoken figures are tracing again');
    }
  }

  private prune(at: number): void {
    const cutoff = at - WINDOW_MS;
    if (this.events.length > 0 && this.events[0].at > cutoff) return;
    this.events = this.events.filter((e) => e.at > cutoff);
  }
}
