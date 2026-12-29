import { Injectable, Logger } from '@nestjs/common';
import type { PageRead } from '../common/trade-figures.monitor';
import { isMarketplace, isSecondHand, mayAnswerTechnical, outranks, RESEARCH_OFF, TIER_RULES } from '@nudge/shared';
import type { ProductAsk, ResearchFinding, ResearchNeeds, SourceLink, SourceTier } from '@nudge/shared';

export const RESEARCH_PROVIDER = Symbol('RESEARCH_PROVIDER');

export interface ResearchRequest {
  // the signed-in distributor's own website, which is the only thing that may carry a seller claim
  sellerDomain?: string | null;
  question: string;
  subject: string;
  needs: ResearchNeeds;
  site?: string | null;
  maker?: string | null;
  ask?: ProductAsk | null;
  focused?: boolean;
}

export interface ResearchResult {
  findings: ResearchFinding[];
  message: string | null;
  reused?: boolean;
}

export interface TradeSearchRequest {
  question: string;
  customerQuestions?: boolean;
}

// never sliced into findings, since that cut throws away every uncited sentence
export interface TradeSearchResult {
  text: string;
  sources: SourceLink[];
}

export interface ResearchProvider {
  look(req: ResearchRequest): Promise<ResearchResult>;
  // null when nothing searched, which is the caller's signal to answer from the model's own knowledge
  explain(req: TradeSearchRequest): Promise<TradeSearchResult | null>;
  // reads a cited page so a brief's passages can be checked against it, absent where no page may be read
  readPage?: (url: string) => Promise<PageRead>;
}

@Injectable()
export class NoResearchProvider implements ResearchProvider {
  private readonly logger = new Logger('research');

  async look(req: ResearchRequest): Promise<ResearchResult> {
    this.logger.log(`research asked for "${req.subject}" and nothing is wired up`);
    // saying it found nothing would claim a search that never ran, which is the same fault as inventing a figure
    return { findings: [], message: RESEARCH_OFF };
  }

  async explain(): Promise<null> {
    return null;
  }
}

export function admissible(findings: readonly ResearchFinding[], needs: ResearchNeeds, aboutSupply = false): ResearchFinding[] {
  // a marketplace keeps its distributor tier for what is on offer, and a rating read off a listing its sellers wrote is refused
  return findings.filter((f) => allowed(f.tier, needs) && (needs !== 'technical' || aboutSupply || !isMarketplace(f.url)));
}

export function allowed(tier: SourceTier, needs: ResearchNeeds): boolean {
  // read off the tier table, so the table and this cannot disagree about who is barred
  if (needs === 'technical') return mayAnswerTechnical(tier);
  // whether this distributor can supply a line is settled by their own records and by nothing published anywhere
  if (needs === 'availability') return TIER_RULES[tier].mayEstablishAvailability;
  return true;
}

export function needsListingCaveat(tier: SourceTier, needs: ResearchNeeds): boolean {
  return needs === 'technical' && isSecondHand(tier);
}

export function strongest(findings: readonly ResearchFinding[]): ResearchFinding | null {
  return findings.reduce<ResearchFinding | null>((best, f) => (best === null || outranks(f.tier, best.tier) ? f : best), null);
}

export function carriesSeveral(needs: ResearchNeeds): boolean {
  return needs === 'people' || needs === 'background';
}

export const RESEARCH_TOP_N = 12;

export const RESEARCH_SPOKEN_N = 3;

// their own listing is the strongest source about their own business and among the weakest about a rating, so the order follows the question
const TECHNICAL_ORDER: readonly SourceTier[] = [
  'manufacturer',
  'independent',
  'seller',
  'distributor',
  'trade_press',
  'informal',
  'unknown',
];

const COMMON_NAME_WORDS = new Set(
  'the and inc llc ltd corp company group global services solutions systems industries technologies electric electrical power supply international holdings partners data controls automation engineering products american national'.split(
    ' ',
  ),
);

export function isPrimary(url: string | null | undefined, subject: string | null | undefined): boolean {
  const host = URL.canParse(String(url ?? '')) ? new URL(String(url)).hostname.toLowerCase() : '';
  if (!host) return false;
  if (/(?:^|\.)gov(?:\.[a-z]{2})?$/.test(host)) return true;
  const site = host.replace(/^www\./, '').replace(/\.[a-z]{2,3}(?:\.[a-z]{2})?$/, '');
  return String(subject ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((w) => w.length >= 4 && !COMMON_NAME_WORDS.has(w) && site.includes(w));
}

export function byStrength(findings: readonly ResearchFinding[], needs?: ResearchNeeds, subject?: string | null): ResearchFinding[] {
  if (needs === 'technical') {
    return [...findings].sort((a, b) => TECHNICAL_ORDER.indexOf(a.tier) - TECHNICAL_ORDER.indexOf(b.tier));
  }
  const primary = (f: ResearchFinding): number => (subject && isPrimary(f.url, subject) ? 0 : 1);
  return [...findings].sort((a, b) => (outranks(a.tier, b.tier) ? -1 : outranks(b.tier, a.tier) ? 1 : primary(a) - primary(b)));
}
