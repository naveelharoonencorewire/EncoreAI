import {
  agedCaveat,
  attribute,
  CODE_DEFERRAL,
  comparedProducts,
  comparesProducts,
  INFORMAL_CAVEAT,
  INFORMAL_MARK,
  INFORMAL_SOME,
  isEvidence,
  isStale,
  listingCaveat,
  namesAModel,
  NOTHING_FOUND,
  NOTHING_QUOTABLE,
  ONLY_STALE,
  RESEARCH_BASIS,
  SOURCES_HEADING,
  sourceLabel,
  sourceRow,
  spokenAttribution,
  UNCONFIRMED_LINE,
} from '@nudge/shared';
import type { GeneratedAnswer, ProductAsk, ResearchFinding } from '@nudge/shared';
import { admissible, byStrength, carriesSeveral, needsListingCaveat, RESEARCH_SPOKEN_N, RESEARCH_TOP_N } from './research.provider';
import type { ResearchRequest } from './research.provider';
import { fallbackResearchSections, researchSections } from './research-sections';
import { comparesKinds, isBriefKindComparison } from './web-search';

export interface ResearchAnswerInput {
  subject: string;
  needs: ResearchRequest['needs'];
  findings: readonly ResearchFinding[];
  now: Date;
  aboutCode?: boolean;
  askedAboutSupply?: boolean;
  question?: string;
  ask?: ProductAsk | null;
  focused?: boolean;
  sections?: unknown;
}

// enough for both sides of a comparison and a third thing named alongside them
const COMPARISON_N = 4;

// five points with a line for each side, a family's name and six products, or two documents and three installation points each
const PRODUCT_ASK_N: Record<ProductAsk, number> = { comparison: 12, family: 7, documents: 8, lifecycle: 4 };
const SHORT_PRODUCT_N = 4;
const MAIN_DIFFERENCE = /^(?:main difference|protection purpose|primary function|what it does|purpose)\s*[:,]\s*/i;
const COMPARISON_CAVEAT = /^(?:important caveat|caveat|dual.function|combined product)\b/i;
const SPEC_POINT =
  /^(?:.*?standards?(?: bodies)?|.*?listing(?: basis)?|.*?markings?|(?:how (?:it|the product) (?:is identified|detects and trips))|ratings?|(?:trip )?thresholds?|specifications?)\s*:/i;
const SPEC_CLAUSE = /\b(?:UL\s*\d+|CSA\s+[A-Z0-9]|\d+\s*mA|(?:series|parallel) arcs?|trip thresholds?|test buttons?)\b/i;
const COMPATIBILITY_CHECK = /^\s*compatibility(?:\s+check)?\b/i;
const CHOICE = /^\s*(?:choose|recommend(?:ation)?|opt for|use)\b/i;
const INVENTORY_CLAIM = /\b(?:in stock|out of stock|on hand|lead[ -]?times?|ships? (?:by|within|in)|inventory)\b/i;
const LIFECYCLE_STATUS =
  /\b(?:lifecycle\s*:|(?:discontinu\w*|obsolete|end[- ]of[- ]life|no longer (?:made|manufactured|produced)|still in production)\b)/i;
const REPLACEMENT_MODEL =
  /\b(?:replacement(?: model| part number)?\s*:|(?:recommended (?:replacement|successor)|replaced by|superseded by|recommends?\b.{0,100}\breplacement)\b)/i;

function lifecyclePriority({ claim }: ResearchFinding): number {
  if (LIFECYCLE_STATUS.test(claim)) return 0;
  return REPLACEMENT_MODEL.test(claim) ? 1 : 2;
}

function briefProductAnswer(input: ResearchAnswerInput): boolean {
  if (input.ask === 'lifecycle') return true;
  const sides = input.ask === 'comparison' ? comparedProducts(input.question ?? '') : null;
  return !!sides && !comparesKinds(sides);
}

function shortProductFindings(findings: ResearchFinding[], input: ResearchAnswerInput): ResearchFinding[] {
  // Leave room for the checks even when the search reports extra specifications first.
  const checks = findings.filter((f) => COMPATIBILITY_CHECK.test(f.claim)).slice(0, 2);
  const choices = findings.filter((f) => !COMPATIBILITY_CHECK.test(f.claim));
  const lifecycle = input.ask === 'lifecycle';
  const priority = lifecycle ? lifecyclePriority : (f: ResearchFinding) => Number(!CHOICE.test(f.claim));
  choices.sort((a, b) => priority(a) - priority(b));
  const first = lifecycle
    ? [choices.find((f) => lifecyclePriority(f) === 0), choices.find((f) => lifecyclePriority(f) === 1)]
    : (comparedProducts(input.question ?? '') ?? []).map((side) => {
        const model = side.split(/\s+/).reverse().find(namesAModel)?.toLowerCase();
        return (
          model &&
          choices.find((f) =>
            f.claim
              .toLowerCase()
              .match(/[a-z0-9-]+/g)
              ?.includes(model),
          )
        );
      });
  const ordered = [...new Set([...first.filter((f): f is ResearchFinding => !!f), ...choices])];
  return [...ordered.slice(0, SHORT_PRODUCT_N - checks.length), ...checks];
}

function heading(input: ResearchAnswerInput): string {
  const sides = input.ask === 'comparison' ? comparedProducts(input.question ?? '') : null;
  if (sides) return `${sides[0]} compared with ${sides[1]}`;
  if (input.ask === 'documents') return `${input.subject}: installation and documentation`;
  if (input.ask === 'family') return `${input.subject}: the product family`;
  return input.subject;
}

// a product-existence question searches as technical and is still a supply question to the rep
function aboutSupply(input: ResearchAnswerInput): boolean {
  return input.askedAboutSupply ?? input.needs === 'availability';
}

// the report title already names the company, so only an exact leading subject is replaced, never another company, a comparison or a source
function withReportSubject(claim: string, subject: string): string {
  const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = subject.trim();
  if (!name) return claim;
  const shortName = name.replace(/(?:[,\s]+(?:llc|inc\.?|ltd\.?|corp\.?|corporation))$/i, '').trim();
  const names = [...new Set([name, shortName])].filter((n) => n.length >= 3).map(escape);
  if (names.length === 0) return claim;
  const prefix = new RegExp(`^(?:${names.join('|')})(?:[’']s|[’'])(?=\\s)`, 'i');
  if (prefix.test(claim)) return claim.replace(prefix, 'Its');
  const subjectPrefix = new RegExp(`^(?:${names.join('|')})(?=\\s)\\s+`, 'i');
  const match = subjectPrefix.exec(claim);
  if (!match) return claim;
  const rest = claim.slice(match[0].length);
  // a longer company name or a compound subject stays spelled out
  if (/^(?:and\b|&)/i.test(rest) || /^[A-Z][A-Z0-9]+\b/.test(rest)) return claim;
  return `It ${rest}`;
}

export function admitted(input: ResearchAnswerInput): ResearchFinding[] {
  const findings = admissible(input.findings, input.needs, aboutSupply(input));
  return input.ask === 'lifecycle' ? findings.filter((f) => f.tier === 'manufacturer' && !INVENTORY_CLAIM.test(f.claim)) : findings;
}

function isPracticalComparisonPoint({ claim }: ResearchFinding): boolean {
  return !COMPARISON_CAVEAT.test(claim) && !SPEC_POINT.test(claim);
}

export function hasPracticalComparisonPoint(findings: readonly ResearchFinding[]): boolean {
  return findings.some(isPracticalComparisonPoint);
}

function initialComparisonFindings(ranked: ResearchFinding[]): ResearchFinding[] {
  const caveat = ranked.find((finding) => COMPARISON_CAVEAT.test(finding.claim));
  const practical = ranked.filter(isPracticalComparisonPoint);
  const main = practical.filter((finding) => MAIN_DIFFERENCE.test(finding.claim));
  const lead = (main.length > 0 ? main : practical.length > 0 ? practical : ranked).slice(0, 2);
  return [...new Set([...lead, ...(caveat ? [caveat] : [])])];
}

function initialComparisonClaim(claim: string): string {
  const prose = claim.replace(MAIN_DIFFERENCE, '');
  const spec = [...prose.matchAll(/[.;]\s+/g)].find((boundary) =>
    SPEC_CLAUSE.test(prose.slice(boundary.index + boundary[0].length).split(/;|\.\s/)[0]),
  );
  return spec ? `${prose.slice(0, spec.index).trimEnd()}.` : prose;
}

export function reportableResearch(input: ResearchAnswerInput): ResearchFinding[] {
  const allowed = admitted(input);
  const usable = allowed.filter((f) => !isStale(f, input.now));
  const ranked = byStrength(usable, input.needs, input.subject);
  if (input.aboutCode) return [];
  if (input.ask === 'comparison' && isBriefKindComparison(input.question ?? '')) return initialComparisonFindings(ranked);
  if (briefProductAnswer(input)) return shortProductFindings(ranked, input);
  return input.focused && carriesSeveral(input.needs)
    ? ranked.slice(0, 3)
    : carriesSeveral(input.needs)
      ? ranked.slice(0, RESEARCH_TOP_N)
      : input.ask
        ? ranked.slice(0, PRODUCT_ASK_N[input.ask])
        : comparesProducts(input.question ?? input.subject)
          ? ranked.slice(0, COMPARISON_N)
          : ranked.slice(0, 1);
}

export function researchAnswer(input: ResearchAnswerInput): GeneratedAnswer {
  if (input.aboutCode) return say(CODE_DEFERRAL);
  const allowed = admitted(input);
  const selected = reportableResearch(input);
  const reported =
    input.ask === 'comparison' && isBriefKindComparison(input.question ?? '')
      ? selected.map((finding) => ({ ...finding, claim: initialComparisonClaim(finding.claim) }))
      : selected;
  if (reported.length === 0) {
    if (input.findings.length === 0) return say(NOTHING_FOUND);
    if (allowed.length > 0) return say(ONLY_STALE);
    // a spec quoted off a trade page is false precision, so it is still withheld
    const owed = aboutSupply(input) ? [NOTHING_QUOTABLE, UNCONFIRMED_LINE] : [NOTHING_QUOTABLE];
    return say(owed.join(' '));
  }

  const claims = reported.map(attribute);
  const caveats: string[] = [];
  const several = reported.length > 1;
  if (reported.some((f) => !isEvidence(f.tier))) caveats.push(several ? INFORMAL_SOME : INFORMAL_CAVEAT);
  const sectioned = !input.focused && carriesSeveral(input.needs) && reported.length > 1;
  const shown = reported.map((f, i) => {
    const displayed = sectioned ? attribute({ ...f, claim: withReportSubject(f.claim, input.subject) }) : claims[i];
    return several && !isEvidence(f.tier) ? `${displayed}${INFORMAL_MARK}` : displayed;
  });
  if (aboutSupply(input) && reported[0].tier !== 'seller') caveats.push(UNCONFIRMED_LINE);
  if (needsListingCaveat(reported[0].tier, input.needs)) caveats.push(listingCaveat(reported[0].tier));
  const sections = sectioned
    ? (researchSections(input.sections, reported.length) ?? fallbackResearchSections(reported.map((f) => f.claim)))
    : null;
  const body = sections
    ? sections.flatMap((section) => ['', `### ${section.title}`, ...section.findingIds.map((id) => `- ${shown[id]}`)])
    : shown.map((line) => `- ${line}`);
  const written = [
    `## ${heading(input)}`,
    ...body,
    ...(caveats.length > 0 ? ['', ...caveats] : []),
    ...sourceLines(reported, input.ask === 'documents'),
  ].join('\n');
  const brief = briefProductAnswer(input);
  const spokenPublishers = new Set<string>();
  const spokenLines = [
    ...reported.slice(0, brief ? SHORT_PRODUCT_N : RESEARCH_SPOKEN_N).map((f, i) => {
      if (!brief) return spokenAttribution(sectioned && i > 0 ? { ...f, claim: withReportSubject(f.claim, input.subject) } : f);
      const publisher = sourceLabel(f);
      if (spokenPublishers.has(publisher)) return f.claim;
      spokenPublishers.add(publisher);
      return spokenAttribution(f);
    }),
    ...caveats,
  ];

  return {
    spoken: spokenLines.join(' '),
    written,
    // only what was reported, since on voice this list is handed to the model, and a withheld claim would be quotable from it
    factualClaims: claims,
    suggestedTalkingPoints: [],
    framing: {
      whyItMatters: null,
      recommendedAction: null,
      // never high, because an outside source is not a figure that can be traced
      confidence: 'medium',
      basis: [RESEARCH_BASIS],
    },
  };
}

export function discardReport(input: ResearchAnswerInput): string | null {
  if (input.findings.length === 0) return null;
  const allowed = admitted(input);
  if (allowed.filter((f) => !isStale(f, input.now)).length > 0) return null;
  const tiers = [...new Set(input.findings.map((f) => f.tier))].join(',');
  return `"${input.subject}" (${input.needs}): found ${input.findings.length}, ${allowed.length} cleared the tier rules, 0 served, tiers were ${tiers}`;
}

function sourceLines(findings: readonly ResearchFinding[], titled = false): string[] {
  if (findings.length === 0) return [];
  // one finding per citation would list a page carrying six claims six times
  const seen = new Set<string>();
  const lines = findings.filter((f) => !seen.has(f.url) && seen.add(f.url)).map((f) => sourceRow(f, titled));
  return ['', SOURCES_HEADING, ...lines];
}

function say(message: string): GeneratedAnswer {
  return { spoken: message, written: message, factualClaims: [], suggestedTalkingPoints: [] };
}

export function agedAnswer(subject: string, finding: ResearchFinding): GeneratedAnswer {
  const said = attribute(finding);
  return {
    spoken: `${spokenAttribution(finding)} ${agedCaveat(finding)}`,
    written: [`## ${subject}`, `- ${said}`, `- ${agedCaveat(finding)}`, ...sourceLines([finding])].join('\n'),
    factualClaims: [said],
    suggestedTalkingPoints: [],
    framing: {
      whyItMatters: null,
      recommendedAction: null,
      confidence: 'low',
      basis: [RESEARCH_BASIS],
    },
  };
}
