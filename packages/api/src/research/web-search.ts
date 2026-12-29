import {
  asksComparisonAdvice,
  classify,
  comparedProducts,
  namesAMaker,
  onATestHost,
  PEOPLE_NAMED_RULE,
  withoutLongDashes,
} from '@nudge/shared';
import type { ProductAsk, ResearchFinding, ResearchNeeds, SourceLink, SourceTier } from '@nudge/shared';
import { withoutAddressToAi } from './addressed-to-ai';

export interface UrlCitation {
  type: string;
  url: string;
  title?: string;
  // where the citation marker sits in the text, so the claim it supports is the run before it
  start_index: number;
  end_index: number;
}

// its own tier apart from trade press, since sharing one would mean a named publication cannot be admitted without admitting any page at all
const UNKNOWN_TIER: SourceTier = 'unknown';

const INLINE_CITATION = /\(\[[^\]]*\]\([^)]*\)\)/g;

export function tierOf(
  url: string,
  manufacturerDomains: readonly string[],
  sellerDomain: string | null = null,
  maker: string | null = null,
): SourceTier {
  const known = classify(url, manufacturerDomains, sellerDomain);
  if (known) return known;
  return isMakerOwnSite(url, maker) ? 'manufacturer' : UNKNOWN_TIER;
}

// the site name has to BE the maker, not merely carry it, or a distributor selling the line is read as the maker
function isMakerOwnSite(url: string, maker: string | null): boolean {
  if (!maker) return false;
  const label = hostOnly(url).split('.').slice(-2)[0] ?? '';
  const name = maker.toLowerCase().replace(/[^a-z0-9]/g, '');
  return label.length > 2 && name.length > 2 && label.toLowerCase() === name;
}

const LIST_PREAMBLE = /^.*?[:]\s*(?=(?:\d+[.)]|[-*•])\s)/s;
const LIST_MARKER = /^\s*(?:\d+[.)]|[-*•])\s+/;
const EMPHASIS = /\*\*|__|(?<![a-z0-9])[*_](?![a-z0-9])/gi;
const ITALIC = /(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/g;
// asked for a manual, the search can write its answer under markdown headings, which would be read into the first claim
const HEADING = /^\s*#{1,6}\s[^\n]*$/gm;
const LEADING_MARK = /^[*_]+\s*/;
const TABLE_RULE = /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*(?::?-{3,}:?[ \t]*)?$/;
const TABLE_EDGE = /^[ \t]*\||\|[ \t]*$/;

function withoutTableLayout(text: string): string {
  const lines = text.split(/\r?\n/);
  return lines
    .filter((line, i) => !TABLE_RULE.test(line) && !(line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '')))
    .map((line) => (TABLE_EDGE.test(line) ? line.replace(/[ \t]*\|[ \t]*/g, ' ') : line))
    .join('\n');
}

export function tidyClaim(text: string): string {
  return withoutLongDashes(
    withoutTableLayout(text)
      .replace(INLINE_CITATION, ' ')
      .replace(HEADING, ' ')
      .replace(LIST_PREAMBLE, '')
      .replace(LIST_MARKER, '')
      .replace(ITALIC, '$1')
      .replace(EMPHASIS, '')
      .replace(/\s+/g, ' ')
      .replace(/\s+([.,;])/g, '$1')
      .trim()
      .replace(LEADING_MARK, ''),
  );
}

export function findingsFrom(
  text: string,
  citations: readonly UrlCitation[],
  fetchedAt: string,
  manufacturerDomains: readonly string[] = [],
  sellerDomain: string | null = null,
  maker: string | null = null,
): ResearchFinding[] {
  const ordered = [...citations].filter((c) => c.type === 'url_citation' && c.url).sort((a, b) => a.start_index - b.start_index);
  const findings: ResearchFinding[] = [];
  let from = 0;
  for (const c of ordered) {
    const claim = withoutAddressToAi(tidyClaim(text.slice(from, Math.max(from, c.start_index))));
    from = Math.max(from, c.end_index);
    if (claim.length === 0 || onATestHost(c.url)) continue;
    findings.push({
      claim,
      tier: tierOf(c.url, manufacturerDomains, sellerDomain, maker),
      sourceName: withoutLongDashes((c.title ?? '').trim()) || hostOnly(c.url),
      url: withoutTracking(c.url),
      // the search tool gives no publication date, and inferring one from the page would be inventing it
      publishedAt: null,
      fetchedAt,
    });
  }
  return findings;
}

const TRACKING = /^(?:utm_[a-z]+|trk|gclid|fbclid|mc_[a-z]+)$/i;

export function withoutTracking(url: string): string {
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return url;
  }
}

function hostOnly(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url);
  return m ? m[1].replace(/^www\./i, '') : url;
}

export interface TextPart {
  type?: string;
  text?: string;
  annotations?: UrlCitation[];
}

const MARKED_LINK = /\s?\(\[[^\]]*\]\(([^)\s]+)\)\)/g;

// a link to a test site is cut where the answer cites it, so the rep never sees the host named in the text either
function withoutTestLinks(text: string): string {
  return text.replace(MARKED_LINK, (whole: string, url: string) => (onATestHost(url) ? '' : whole));
}

export function wholeAnswer(parts: readonly TextPart[]): { text: string; sources: SourceLink[] } {
  const said: string[] = [];
  const sources: SourceLink[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (part.type !== 'output_text' || !part.text) continue;
    said.push(withoutAddressToAi(withoutTestLinks(part.text)));
    for (const c of part.annotations ?? []) {
      const url = c.type === 'url_citation' && c.url ? withoutTracking(c.url) : null;
      if (!url || seen.has(url) || onATestHost(url)) continue;
      seen.add(url);
      sources.push({ name: withoutLongDashes((c.title ?? '').trim()) || hostOnly(url), url });
    }
  }
  return { text: said.join('\n\n'), sources };
}

function saysMoreThan(question: string | null, subject: string): question is string {
  const q = (question ?? '').trim();
  if (q.length === 0) return false;
  const left = q
    .toLowerCase()
    .replace(subject.toLowerCase(), '')
    .replace(/[^a-z0-9]+/g, '');
  return left.length > 0;
}

// a product name with no maker behind it can reach a virtual reality brand, and a product line is only unique inside its own trade
const TRADE_CONTEXT =
  'This is a product sold through electrical, industrial and automation distribution. A product of the same name in any other market is not this one.';

export function searchPrompt(
  subject: string,
  needs: ResearchNeeds,
  site: string | null,
  maker: string | null = null,
  question: string | null = null,
  productAsk: ProductAsk | null = null,
  focused = false,
): string {
  if (focused && question && (needs === 'people' || needs === 'background')) {
    return [
      `The rep asked Nudge about "${subject}": ${question}`,
      ...(site ? [`The rep specified the ${site} site; distinguish it from the company as a whole.`] : []),
      'Find published sources with the facts that bear on what the rep asked, and report those. Leave out a general profile and facts unrelated to it.',
      // a question asking for hypotheses or for "our account data" is otherwise refused under rule 2, or answered with inferences cited to a source
      "Nudge adds the rep's own account figures to the answer itself, so search only for what published sources say, and never ask for account data or anything else.",
      'Where the question asks for hypotheses, ideas or advice, Nudge writes those too: find and report the published facts they would rest on, such as recent results, announcements, plans and priorities, and write no hypothesis yourself.',
      identityRule(subject),
      ONLY_WHAT_A_SOURCE_SAYS,
      '3. Give only the relevant answer in up to three short factual sentences, with a citation for each. If the evidence is ambiguous or does not establish the requested fact, say so rather than guessing.',
      NEVER_SUPPLY,
      `4b. ${PROFILE_LISTS_RULE}`,
      nothingSolid(5),
    ].join('\n');
  }
  if (needs === 'people') return sweep(subject, site, PEOPLE_ANGLES, PEOPLE_OPENER);
  if (needs === 'background') return sweep(subject, site, BACKGROUND_ANGLES, BACKGROUND_OPENER);
  const sides = productAsk === 'comparison' ? comparedProducts(question ?? '') : null;
  if (sides) return comparisonPrompt(sides, question);
  if (productAsk === 'lifecycle') {
    return [
      `Look up the manufacturer lifecycle and replacement guidance for "${subject}".`,
      ...(question ? [`What the rep asked: ${question}`] : []),
      maker ? `Start with ${maker}'s own documentation.` : TRADE_CONTEXT,
      'Search the manufacturer catalog, legacy product pages or official migration notice for every exact model in the question before searching for installation details.',
      'Lead with a Lifecycle sentence giving the status of every requested model, then a Recommended replacement sentence giving the exact orderable model or catalog identifier for each. Name all covered legacy models explicitly. A single cited sentence can cover models with the same status or successor.',
      'If you cannot confirm a model, say which part is unconfirmed. Do not shorten a published replacement part number to a series name. If the source only names a series, say so.',
      'Use at most four short lines and aim for 65 words before citations. After the status and replacement, give up to two Compatibility check lines. Keep conditions that can prevent a direct swap, such as a required relay, control signal or voltage mismatch. Skip secondary settings, catalog variants and installation steps. Cite the manufacturer immediately after each line.',
      'A listing is not evidence of current production. Do not claim stock, lead time or what the distributor can supply.',
      nothingSolid(3),
    ].join('\n');
  }
  if (productAsk === 'documents' || productAsk === 'family')
    return productPrompt(subject, productAsk, maker, saysMoreThan(question, subject) ? question : null);
  // the subject is often just the maker, and asking for a whole company's specification can return downlights when the rep asked about energy management
  const asked = saysMoreThan(question, subject) ? question : null;
  const ask =
    needs === 'technical'
      ? `The published specification for "${subject}", from the manufacturer's own documentation.`
      : `Who distributes "${subject}".`;
  return [
    ask,
    ...(asked ? [`What the rep asked, and what the answer has to address: ${asked}`] : []),
    // named, with no domain, since some rows of the prefix map still carry a site from an old acquisition
    ...(maker ? [`This is a ${maker} product. Start from ${maker}'s own documentation before looking anywhere else.`] : [TRADE_CONTEXT]),
    'Rules you must follow:',
    identityRule(subject),
    ONLY_WHAT_A_SOURCE_SAYS,
    '3. Two or three short factual sentences at most. No advice, no summary of what it means, no sales framing.',
    NEVER_SUPPLY,
    nothingSolid(5),
  ].join('\n');
}

const PRODUCT_ASKS: Record<'documents' | 'family', { ask: (s: string) => string; report: string }> = {
  documents: {
    ask: (s) =>
      `Find the manufacturer's own installation instructions and product documentation for "${s}": the installation instructions or manual, and the datasheet or specification sheet.`,
    report:
      "3. For each document you find, write one sentence naming it as the manufacturer titles it and saying what it covers, and cite the document itself: the PDF or the page that hosts it, on the manufacturer's own site wherever one exists. Then give up to three of the most important installation points it states, one short sentence each, each cited to that document. No advice beyond what the document says.",
  },
  family: {
    ask: (s) =>
      `Name the product family that "${s}" belongs to, as the manufacturer names it, and its lead products: the main series, models or product types the manufacturer offers in that family.`,
    report:
      "3. Start with one sentence naming the family, cited. Then one short factual sentence per lead product, up to six, each saying what it is and cited to the manufacturer's own page for it wherever one exists. No advice and no sales framing.",
  },
};

function productPrompt(subject: string, ask: 'documents' | 'family', maker: string | null, asked: string | null): string {
  return [
    PRODUCT_ASKS[ask].ask(subject),
    ...(asked ? [`What the rep asked, and what the answer has to address: ${asked}`] : []),
    ...(maker ? [`This is a ${maker} product. Start from ${maker}'s own documentation before looking anywhere else.`] : [TRADE_CONTEXT]),
    'Rules you must follow:',
    identityRule(subject),
    ONLY_WHAT_A_SOURCE_SAYS,
    PRODUCT_ASKS[ask].report,
    NEVER_SUPPLY,
    nothingSolid(5),
  ].join('\n');
}

export function comparesKinds([a, b]: [string, string]): boolean {
  return !/\d/.test(`${a} ${b}`) && !namesAMaker(a) && !namesAMaker(b);
}

const COMPARISON_DETAILS =
  /\b(?:details?|detailed|in[ -]depth|standards?|UL\s*\d+|ratings?|specs?|specifications?|thresholds?|markings?|test buttons?)\b/i;

export function asksForComparisonDetails(question: string): boolean {
  return COMPARISON_DETAILS.test(question);
}

export function isBriefKindComparison(question: string): boolean {
  const sides = comparedProducts(question);
  return sides !== null && comparesKinds(sides) && !asksForComparisonDetails(question);
}

// two products point by point, since asking for the first one's specification returns two lines and no comparison at all
function comparisonPrompt([a, b]: [string, string], question: string | null): string {
  if (comparesKinds([a, b])) {
    const detailed = asksForComparisonDetails(question ?? '');
    return [
      `Compare "${a}" and "${b}" as kinds of product using safety agencies, standards bodies or manufacturer documentation.`,
      ...(question ? [`What the rep asked, and what the answer has to address: ${question}`] : []),
      TRADE_CONTEXT,
      'Rules you must follow:',
      `1. Report what holds for the kind. One maker's product may illustrate a point, said as that maker's, but its ratings and its line are never the kind's. A source that explains both kinds can support both points.`,
      ONLY_WHAT_A_SOURCE_SAYS,
      detailed
        ? '3. Give the technical details requested and lead with the main difference. Where sources give different figures for the same thing, such as a nominal rating and the range it trips in, say both in one sentence and which is which. Cite each claim. No verdict and no advice.'
        : '3. Lead with a Main difference line that covers both kinds and explains what each does or protects against. If each kind needs its own source, use one line per kind in the format Main difference: [product kind] [what it does]. Add an Important caveat line when it changes what the reader needs to know. For protective devices, include whether one dual-function device can provide both functions when a source confirms it. Use at most three short lines and about 55 words before citations. Leave trip ranges, standards lists, markings and testing details for a follow-up. Cite each line immediately. No verdict and no advice.',
      'Return plain text, one cited finding per line. Do not use tables, pipes or headings.',
      NEVER_SUPPLY,
      nothingSolid(5),
    ].join('\n');
  }
  const advice = asksComparisonAdvice(question ?? '');
  return [
    `Compare "${a}" and "${b}" on what their manufacturers publish.`,
    ...(question ? [`What the rep asked, and what the answer has to address: ${question}`] : []),
    TRADE_CONTEXT,
    'Rules you must follow:',
    `1. Only report something you can tie to "${a}" or "${b}" themselves. A product whose name merely resembles either one is a different product.`,
    'Check the manufacturer’s own datasheet or product page for each exact model separately before drafting. Use the named maker for both when the question names a single maker. Cover both models before adding details. If one cannot be verified, identify what is missing without labeling it Choose.',
    ONLY_WHAT_A_SOURCE_SAYS,
    advice
      ? '3. Lead with when to choose each model. Write one short Choose line per model and give the documented difference that drives that choice in the same line.'
      : "3. Report the decisive documented difference in one short line about each product, each cited to that product's own documentation. Give a recommendation only if requested.",
    'Use at most four short lines and aim for 65 words before citations. Add a Compatibility check line for any voltage, wiring, interface or equipment constraint that matters before choosing, even when shared. Use at most two such lines. Skip other shared features and repeated specs. Cite each line immediately using the documentation that supports it.',
    'Return plain text, one cited finding per line. Do not use tables, pipes or headings.',
    NEVER_SUPPLY,
    nothingSolid(5),
  ].join('\n');
}

const PEOPLE_OPENER = 'Find the named individuals at the company, each with their job title.';

const PEOPLE_ANGLES = [
  'leadership team, executives, CEO, president, vice presidents, directors and owners',
  'the LinkedIn company page and the people shown on it, not its job adverts',
  'the about, team, leadership, management and careers pages of their own website',
  'organisation chart and company profile sites that list executives by name',
  'press releases and trade publications that quote or name someone there',
];

const BACKGROUND_OPENER = 'Build a picture of what this company is doing now, for a rep who is about to walk into a meeting there.';

const BACKGROUND_ANGLES = [
  'news, press releases and announcements from the last two years',
  'the blog, news and article pages on their own website, including individual posts rather than just the index',
  'acquisitions, partnerships, new lines carried, new locations and expansions',
  'company profile, size, ownership, history and the markets they serve',
  'trade publications and local business press covering them',
  'results, filings and investor announcements, including those of a parent company where they belong to a larger group',
  'what is happening in the industry they sell into, reported against them by name rather than in general',
];

// one pass takes whatever ranked first and stops, so the angles are named and the model is told each one is its own search
function sweep(subject: string, site: string | null, angles: readonly string[], opener: string): string {
  const scope = site
    ? `Prefer anything about their ${site} site. Where nothing names that site, give what is known for the company as a whole and say that is what it is.`
    : '';
  return [
    `${opener} The company is "${subject}".`,
    scope,
    // it settles on the company's own site and reports from nothing else, and their own site is the one place that never covers what is said about them
    "First find the company's own official website, so you can tell them apart from companies with similar names. That is for your own use: never report the website as one of the facts.",
    'Run a SEPARATE web search for each of the following. Do not stop after the first one, and do not merge them into a single query:',
    ...angles.map((a, i) => `${String.fromCharCode(97 + i)}. "${subject}" ${a}`),
    'No more than half of what you report may come from any one website. Where several facts come from the same site, search somewhere else before reporting them.',
    'Rules you must follow:',
    identityRule(subject),
    ONLY_WHAT_A_SOURCE_SAYS,
    `3. Report everything you find, one short factual sentence each, up to ${RESEARCH_CLAIM_CAP}. Do not group them, do not summarise, do not leave one out because it seems minor.`,
    NEVER_SUPPLY,
    '5. Prefer the page that carries the fact itself over one that merely mentions it, and treat a job advert as a source about hiring rather than about people.',
    `5b. ${PROFILE_LISTS_RULE}`,
    '6. Where two sources disagree about someone, report the one whose page is about that company and say what it says.',
    `6b. ${PEOPLE_NAMED_RULE}`,
    '7. Write each fact as one plain complete sentence that names the company. Do not number them, do not write an introduction, and do not use bold or any other markdown.',
    nothingSolid(8),
  ]
    .filter(Boolean)
    .join('\n');
}

const RESEARCH_CLAIM_CAP = 12;

function identityRule(subject: string): string {
  const own = `1. Only report something you can tie to "${subject}" itself. Companies share names, and an aggregator page filed under a different company name is not evidence about this one. If what you find is about a different organisation, report nothing.`;
  const near = `1b. A company whose name merely resembles "${subject}" is a different company. A name that differs only by a company form such as LLC, Inc, Co or Ltd, or only in its capitals, is the same name: call the company by its plain name and say nothing about the difference. An account name is often cut short or written in a short form, so a source giving the full name of plainly the same company (Amazon Web Services for AMAZON AWS) is about it: report the fact and say which name the source used in the same sentence. Where a source names the organisation differently in any other way, say which name it used in the same sentence, or leave the fact out.`;
  return [own, near].join(String.fromCharCode(10));
}

const ONLY_WHAT_A_SOURCE_SAYS = '2. State only what a source says. Never infer, never estimate, never fill a gap from your own knowledge.';

// a profile site's "competitors" page names firms in other countries and other trades, and different ones from one search to the next
const PROFILE_LISTS_RULE =
  'A "competitors", "alternatives" or "similar companies" list on a company profile or data site (Craft, Owler, Growjo, ZoomInfo and the like) is made by that site, not reported by anyone: never report it. Name a firm as a competitor only where a source says the two compete, such as a contract award, a bid list or trade press naming both, and give the date of an old one.';

const NEVER_SUPPLY = '4. Never say whether a product can be supplied or whether anyone is an authorised distributor.';

function nothingSolid(n: number): string {
  return `${n}. If you find nothing solid, say so in one sentence and cite nothing.`;
}
