import { Injectable, Logger } from '@nestjs/common';
import { LOOKBACK_DAYS, reusable } from './research-store';
import type { ResearchStore } from './research-store';
import type { ResearchProvider, ResearchRequest, ResearchResult, TradeSearchRequest, TradeSearchResult } from './research.provider';

// so what an earlier build found is never served after a deploy
const SERVING_SINCE = new Date();

@Injectable()
export class RememberedResearchProvider implements ResearchProvider {
  private readonly logger = new Logger('research');
  readonly readPage?: ResearchProvider['readPage'];

  constructor(
    private readonly store: ResearchStore,
    private readonly web: ResearchProvider,
    private readonly clock: () => Date = () => new Date(),
    private readonly servingSince: Date = SERVING_SINCE,
  ) {
    this.readPage = web.readPage;
  }

  async look(req: ResearchRequest): Promise<ResearchResult> {
    // an earlier broad sweep of the same subject can hold facts unrelated to a focused question
    if (req.focused) return this.web.look(req);
    const now = this.clock();
    const again = await this.alreadyHeld(req, now);
    if (again.length > 0) {
      this.logger.log(`"${req.subject}" (${req.needs}) answered from ${again.length} findings already held, no search run`);
      return { findings: again, message: null, reused: true };
    }
    return this.web.look(req);
  }

  // the store is keyed by the subject looked up, and a question about a whole trade names no subject to key on
  async explain(req: TradeSearchRequest): Promise<TradeSearchResult | null> {
    return this.web.explain(req);
  }

  private async alreadyHeld(req: ResearchRequest, now: Date): Promise<ResearchResult['findings']> {
    try {
      const since = new Date(Math.max(now.getTime() - LOOKBACK_DAYS * 86_400_000, this.servingSince.getTime()));
      const held = (await this.store.recent(req.subject, since)).filter(
        (r) => Date.parse(r.finding.fetchedAt) >= this.servingSince.getTime(),
      );
      return reusable(held, req.question, req.subject, now);
    } catch (e) {
      this.logger.warn(`could not read held findings for "${req.subject}": ${(e as Error).message}`);
      return [];
    }
  }
}
