import { withoutLongDashes } from './house-style';
import { asksTheirCompetitors } from './metrics';

export const SOURCE_TIERS = ['seller', 'manufacturer', 'independent', 'distributor', 'trade_press', 'informal', 'unknown'] as const;

export type SourceTier = (typeof SOURCE_TIERS)[number];

export type TechnicalClaim = 'authoritative' | 'second_hand' | 'no';

export interface TierRule {
  // lower is stronger, and a claim from a weaker tier never overrides a stronger one
  rank: number;
  spoken: string;
  technicalClaim: TechnicalClaim;
  mayEstablishAvailability: boolean;
}

export const TIER_RULES: Record<SourceTier, TierRule> = {
  seller: {
    rank: 1,
    spoken: 'your own records',
    technicalClaim: 'second_hand',
    mayEstablishAvailability: true,
  },
  manufacturer: {
    rank: 2,
    spoken: "the manufacturer's own documentation",
    technicalClaim: 'authoritative',
    mayEstablishAvailability: false,
  },
  independent: {
    rank: 3,
    spoken: 'an independent certification or standards body',
    technicalClaim: 'authoritative',
    mayEstablishAvailability: false,
  },
  distributor: {
    rank: 4,
    spoken: 'a distributor listing',
    technicalClaim: 'second_hand',
    mayEstablishAvailability: false,
  },
  trade_press: {
    rank: 5,
    spoken: 'a trade publication',
    technicalClaim: 'second_hand',
    mayEstablishAvailability: false,
  },
  informal: {
    rank: 6,
    spoken: 'an informal source',
    technicalClaim: 'no',
    mayEstablishAvailability: false,
  },
  unknown: {
    rank: 7,
    spoken: 'a source I could not identify',
    technicalClaim: 'no',
    mayEstablishAvailability: false,
  },
};

export function outranks(a: SourceTier, b: SourceTier): boolean {
  return TIER_RULES[a].rank < TIER_RULES[b].rank;
}

export function isEvidence(tier: SourceTier): boolean {
  return tier !== 'informal';
}

// the one place that decides whether a tier answers a technical question
export function mayAnswerTechnical(tier: SourceTier): boolean {
  return TIER_RULES[tier].technicalClaim !== 'no';
}

export function isSecondHand(tier: SourceTier): boolean {
  return TIER_RULES[tier].technicalClaim === 'second_hand';
}

export const INFORMAL_CAVEAT = 'That came from an informal source rather than a published one, so treat it as a lead rather than a fact.';

// with many claims above it "that" points at nothing, so each informal line is marked where it sits
export const INFORMAL_MARK = ' (informal)';
export const INFORMAL_SOME =
  'Lines marked informal came from a forum, a video or a social post rather than a published source, so treat them as leads rather than facts.';

export function listingCaveat(tier: SourceTier): string {
  return `That came from ${TIER_RULES[tier].spoken} rather than the manufacturer's own documentation, so it is worth checking against the datasheet before you quote it.`;
}

export interface ResearchFinding {
  claim: string;
  tier: SourceTier;
  sourceName: string;
  url: string;
  // when the source itself was published or last revised, not when it was fetched
  publishedAt: string | null;
  fetchedAt: string;
}

// the words a certification claim can use, which the framework is explicit are not interchangeable
export const CERTIFICATION_TERMS = [
  'designed to meet',
  'tested to',
  'listed',
  'recognized',
  'classified',
  'certified',
  'compliant when installed as directed',
] as const;

export type CertificationTerm = (typeof CERTIFICATION_TERMS)[number];

export function attribute(f: ResearchFinding): string {
  const when = f.publishedAt ? `, ${f.publishedAt}` : '';
  return `${f.claim} (${sourceLabel(f)}${when})`;
}

const SPOKEN_SOURCE_MAX = 34;

// where the registrable name sits one label further left
const MULTI_SUFFIX = ['co.uk', 'com.au', 'com.cn', 'co.jp', 'com.br', 'com.mx', 'co.nz', 'co.za'];

export function publisherOf(url: string): string {
  const host = hostLabel(url).split(':')[0];
  const parts = host.split('.').filter(Boolean);
  const back = MULTI_SUFFIX.includes(parts.slice(-2).join('.')) ? 3 : 2;
  const label = parts.length >= back ? parts[parts.length - back] : (parts[0] ?? host);
  if (!label) return host;
  return label.length <= 3 ? label.toUpperCase() : label.charAt(0).toUpperCase() + label.slice(1);
}

export function sourceLabel(f: ResearchFinding): string {
  // a maker or a seller publishes under its own address, and its page titles are document names, so none of them names a publisher
  if (f.tier === 'manufacturer' || f.tier === 'distributor' || f.tier === 'seller') return publisherOf(f.url);
  // headlines separate on a pipe or either dash, and the en dash is an escape so it is not mistaken for the hyphen beside it
  const parts = f.sourceName
    .split(/\s+[|\u2013-]\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const last = parts[parts.length - 1] ?? '';
  if (parts.length > 1 && last.length > 0 && last.length <= SPOKEN_SOURCE_MAX) return last;
  if (parts.length === 1 && last.length <= SPOKEN_SOURCE_MAX) return last;
  return hostLabel(f.url);
}

export function spokenAttribution(f: ResearchFinding): string {
  return `${f.claim} According to ${sourceLabel(f)}.`;
}

// a standard moves slowly and a distributor page changes weekly
export const FRESH_DAYS: Record<SourceTier, number> = {
  seller: 1,
  manufacturer: 90,
  independent: 180,
  distributor: 7,
  trade_press: 30,
  informal: 7,
  unknown: 7,
};

export function isStale(f: ResearchFinding, now: Date): boolean {
  const age = (now.getTime() - new Date(f.fetchedAt).getTime()) / 86_400_000;
  return age > FRESH_DAYS[f.tier];
}

export function agedCaveat(f: ResearchFinding): string {
  return `The only source I have for this is ${f.sourceName}${f.publishedAt ? ` from ${f.publishedAt}` : ''}, so it is worth confirming before you use it.`;
}

export const UNCONFIRMED_LINE = 'Before presenting this option, confirm that your company carries the line in the customer territory.';

export const CODE_DEFERRAL =
  'This may be affected by the locally adopted code and project specification. Confirm the requirement with the engineer or authority having jurisdiction.';

// the format lives here because the API writes it and the browser reads it
export const SOURCES_HEADING = 'Sources:';

const SOURCE_ROW_MAX = 80;

export function sourceRow(f: ResearchFinding, titled = false): string {
  // the block is one source per line as "- name: url", so a title carrying a colon or a line break breaks the row and the link is silently lost
  const cleaned = f.sourceName
    .replace(/[\r\n]+/g, ' ')
    .replace(/:/g, ' ')
    .replace(/[|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SOURCE_ROW_MAX)
    .trim();
  const named =
    (!titled && (f.tier === 'manufacturer' || f.tier === 'distributor' || f.tier === 'seller')) || fileTitle(cleaned)
      ? ''
      : withoutLongDashes(cleaned);
  return `- ${named || sourceLabel(f) || hostLabel(f.url)}: ${f.url}`;
}

// a PDF's own title is often the file it was made from, such as "Microsoft Word - R817123R00V2.doc"
function fileTitle(title: string): boolean {
  return /^microsoft (word|excel|powerpoint)\b|\.(docx?|pdf|xlsx?|pptx?)$|^[\w-]+\.\w{2,4}$/i.test(title.trim());
}

export interface SourceLink {
  name: string;
  url: string;
}

// only http and https ever become a link, so a crafted url inside an answer cannot run anything when it is clicked
function linkable(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

const WANTS_LINK = /\b(link|links|url|source for that|sources for that|read more|learn more|where can i (read|find|learn))\b/i;

export function asksForLink(text: string): boolean {
  return WANTS_LINK.test(text);
}

export function linkAnswer(sources: readonly SourceLink[]): string {
  if (sources.length === 0) {
    return 'That last answer rested on no published source I can link you to, so there is nothing for me to send.';
  }
  return ['Here is what that came from:', ...sources.map((s) => `- ${s.name}: ${s.url}`)].join('\n');
}

export function splitSources(text: string): { body: string; sources: SourceLink[] } {
  // a line can reach this from a transport event or from storage, and a missing one would take the whole screen down
  if (typeof text !== 'string') return { body: '', sources: [] };
  const rows = text.split('\n');
  const at = rows.findIndex((r) => r.trim() === SOURCES_HEADING);
  if (at < 0) return { body: text, sources: [] };

  const sources: SourceLink[] = [];
  for (const row of rows.slice(at + 1)) {
    const m = /^-\s*(.+?):\s*(\S+)\s*$/.exec(row.trim());
    if (m && linkable(m[2])) sources.push({ name: m[1].trim(), url: m[2].trim() });
  }
  return { body: rows.slice(0, at).join('\n').trimEnd(), sources };
}

export function hostLabel(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url);
  return m ? m[1].replace(/^www\./i, '') : url;
}

export const SEARCH_THE_WEB = 'Search the web';

export function webLookupQuestion(name: string): string {
  return `I can't find ${name} in your accounts. Shall I look them up on the web?`;
}

export function nearAccountsQuestion(name: string, options: readonly string[]): string {
  const which = options.length === 1 ? options[0] : `one of these: ${options.slice(0, -1).join(', ')} or ${options[options.length - 1]}`;
  return `I can't find ${name} in your accounts. Did you mean ${which}? If not, I can look them up on the web.`;
}

export function notOneOfTheirs(name: string): string {
  return `${name} is not one of your accounts, so I have no figures of your own to add to that.`;
}

// an account of theirs the answer layer carries no figures for has only one source to offer, so it is said with no question
export function ownAccountWithoutFigures(name: string): string {
  return `${name} is one of your accounts, but I don't hold any figures for it, so this is from what's published about them.`;
}

export function ownAccountChoice(name: string): string {
  return `${name} is one of your accounts. Do you want their figures, or what is published about them?`;
}

// the account named in full, since the rep may have typed a spelling the search took for it
export function nothingPublishedOffer(name: string): string {
  return `I couldn't find anything published about ${name}, but ${name} is one of your accounts. Do you want their figures?`;
}

export function severalAccountsChoice(names: readonly string[], words: string): string {
  const who =
    names.length <= 3
      ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} are your accounts.`
      : `${names.length} of your accounts have names starting ${words}.`;
  return `${who} Do you want their figures, or what is published about ${words}?`;
}

export type SourceChoice = 'figures' | 'published';

const ALREADY_PUBLISHED =
  /\b(news|press|online|published|public|research|web|internet|latest|happening|update|updates|article|reports?|reported|announce[a-z]*|acquisition|merger|hiring|expansion|certif[a-z]*|specs?|specification[a-z]*|datasheet)\b/i;

// their data holds no competitors, so asking who an account competes with can only mean what is published
export function asksForPublished(text: string): boolean {
  return ALREADY_PUBLISHED.test(text) || asksTheirCompetitors(text);
}

// a fact only the published record holds, so where they are or who owns them is never their figures, where "tell me about them" can be either
const PUBLIC_FACT =
  /\b(?:locat\w*|based|headquarter\w*|head\s*office|hq|owns?|owner\w*|owned|founded|established|parent\s+company|subsidiar\w*|website|address|phone|email|ceo|president|who\s+runs|employees|headcount|history)\b/i;

export function asksAPublicFact(text: string): boolean {
  return PUBLIC_FACT.test(String(text ?? '')) || asksWhatTheySell(text);
}

// the account selling, not the rep: "what could I sell them" and "what should we be selling" are the rep's own, and their data holds only what they buy
export function asksWhatTheySell(text: string): boolean {
  const t = String(text ?? '');
  if (!/\bsell(?:s|ing)?\b/i.test(t)) return false;
  return !/\b(?:i|we|you)\b[^?.!]*\bsell/i.test(t) && !/\bsell(?:ing)?\s+(?:to\s+)?them\b/i.test(t);
}

const ALREADY_FIGURES = /\b(brief|briefing|figures?|numbers|sales|revenue|margin|orders|spend|their (industry|sector|trade|market))\b/i;

export function choseTheirFigures(text: string): boolean {
  return ALREADY_FIGURES.test(text);
}

const WANTS_PUBLISHED = /\b(published|news|web|online|internet|outside|external|public|press|second|latter|research)\b/i;

const WANTS_FIGURES = /\b(figures?|numbers?|sales|data|mine|my|our|ours|own|internal|first|former|yes|yeah|yep|please)\b/i;

// the words a reply picking a source is put in, so a new question holding "my" or "sales" is not read as a pick
const CHOOSING_WORDS = new Set(
  (
    'the a an their theirs them they it its this that those one ones about what is are be from on in of to for with and just go use using ' +
    'check look search google i d s ll let want would like prefer please thanks thank you ok okay sure do can could show give me us stuff info ' +
    'information side up pull get'
  ).split(' '),
);

// a reply opening like a question may hold no word of its own, as "what about my margin" asks and picks nothing
const OPENS_A_QUESTION = /^\s*(?:what|how|which|who|when|why|where|can|could|do|does|is|are|show|give|tell|brief)\b/i;

const NOT_A_PICK_ALONE = new Set(['please', 'my', 'our']);

export function readSourceChoice(text: string): SourceChoice | null {
  const words = String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const ownWords = words.filter((w) => !CHOOSING_WORDS.has(w) && !WANTS_PUBLISHED.test(w) && !WANTS_FIGURES.test(w)).length;
  if (ownWords > (OPENS_A_QUESTION.test(text) ? 0 : 1)) return null;
  // a lone "please" or "my" picks nothing, where "yes please" or "mine" does
  if (words.every((w) => NOT_A_PICK_ALONE.has(w))) return null;
  const published = WANTS_PUBLISHED.test(text);
  const figures = WANTS_FIGURES.test(text);
  if (published === figures) return null;
  return published ? 'published' : 'figures';
}

export const NOTHING_FOUND = 'I could not find that in a source I can stand behind, so I would rather not guess at it.';

// an outage, a bad key or a rate limit is no evidence about the product, so it is never told as finding nothing
export const LOOKUP_FAILED =
  'The search could not be reached just now, so I cannot say either way. Ask me again in a moment and I will have another go.';

export const LOOKUP_TOO_SLOW =
  'That search was taking too long, so I stopped it rather than leave you waiting. Ask me again and I will have another go.';

export const NOTHING_QUOTABLE =
  'I found material on that, but none of it from a source I would stand behind for this kind of question, so it is worth checking directly rather than taking it from me.';

export const ONLY_STALE =
  'What I have on that is older than I would rely on, so I would rather check it again than give you something out of date.';

export const RESEARCH_NEEDS = ['technical', 'availability', 'background', 'people'] as const;

export type ResearchNeeds = (typeof RESEARCH_NEEDS)[number];

export function isResearchNeeds(value: string): value is ResearchNeeds {
  return (RESEARCH_NEEDS as readonly string[]).includes(value);
}

const OUR_SUPPLY =
  /\b(we|us|our|ours|stock|stocked|stocks|carry|carries|carrying|supply|supplied|supplier|order|ordering|lead ?time|authoris\w*|authoriz\w*|available|availability|get hold of|source it)\b/i;

function saidWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

// a rep answering the clarifying question has named nothing, and holding the subject to that one word loops the lookup
const SAYING_YES = /^(yes|yeah|yep|yup|sure|ok|okay|please|correct|right|that one|do it|go ahead|look it up)\b/i;

// a name is misheard as a name that starts the same way, so this many letters in common at the start marks a mishearing
const SAME_START = 4;

// the model picks the subject and can pick a company the rep never named
export function subjectWasSaid(subject: string, asked: string): boolean {
  const said = saidWords(asked);
  if (said.length === 0) return true;
  // a hyphenated account name said aloud comes back run together with the hyphen heard as nothing
  const heard = said.join('');
  // short words are prefixes and initials, seldom names, and holding those to the test would refuse half their catalogue
  const words = saidWords(subject).filter((w) => w.length > 3);
  if (words.length === 0 || words.every((w) => heard.includes(w))) return true;
  if (SAYING_YES.test(asked.trim())) return true;
  if (!words.some((w) => heard.includes(w))) return false;
  const named = said.filter((s) => s.length > SAME_START - 1);
  return !words.some((w) => !heard.includes(w) && named.some((s) => s.slice(0, SAME_START) === w.slice(0, SAME_START)));
}

export function asksOurSupply(question: string): boolean {
  return OUR_SUPPLY.test(question);
}

const A_SPEC_QUESTION =
  /\b(difference between|differences between|compare|compared|comparison|instead of|rather than|versus|vs\.?|work together|works with|work with|when (should|would) i|which (one|of these|should)|what does .{1,40} bring|where does .{1,40} fit|spec|specs|specification|rating|rated|capacity|supports?|(do|does|did) \S+( \S+)? (make|makes|manufacture|produce|offer|sell) (a|an|any))\b/i;

// a background sweep runs five angles and a technical ask one, so a spec question answered as a sweep takes about three times as long
export function asksAboutTheSpec(question: string): boolean {
  return A_SPEC_QUESTION.test(String(question ?? ''));
}

const A_COMPARISON =
  /\b(difference between|differences between|compare|compared|comparison|instead of|rather than|versus|vs\.?|work together|which (one|is better|should))\b/i;

export function comparesProducts(question: string): boolean {
  return A_COMPARISON.test(String(question ?? ''));
}

export type ProductAsk = 'documents' | 'family' | 'comparison' | 'lifecycle';

const PRODUCT_LIFECYCLE =
  /\b(discontinu\w*|end[- ]of[- ]life|obsolete|still (?:made|manufactured|in production)|phased out|successor|supersed\w*)\b/i;
const PRODUCT_REPLACEMENT =
  /\b(?:replacement(?:s| model)? for|recommended replacements?|replaced by|(?:what|which|recommend)\b[^?.!]{0,80}\breplacements?|(?:what|which)\b[^?.!]{0,80}\breplaces?)\b/i;
const DISTRIBUTOR_SUPPLY =
  /\b(?:(?:we|our|you|your)\b[^?.!;,]{0,36}\b(?:carry|stock|supply|inventory|warehouse|authori[sz]\w*)|can (?:we|you) (?:get|order)|do (?:we|you) (?:still )?have|in stock|lead[ -]?time|ship(?:ping)? by)\b/i;

export function asksProductLifecycle(question: string): boolean {
  return (
    namesAModel(question) &&
    (PRODUCT_LIFECYCLE.test(question) ||
      PRODUCT_REPLACEMENT.test(question) ||
      (/\bstill available\b/i.test(question) && !DISTRIBUTOR_SUPPLY.test(question)))
  );
}

export function asksComparisonAdvice(question: string): boolean {
  return /\b(?:recommend|which (?:one|should|would|is better)|(?:when|under what circumstances) (?:should|would|to)|(?:when|where) to use|what to use)\b/i.test(
    question,
  );
}

const WANTS_DOCUMENTS =
  /\b(install(?:ation|ing)?\s+(?:instructions?|manuals?|guides?|sheets?|steps|procedure)|how (?:do i|to|would i|should i) (?:install|wire|mount)|wiring (?:diagrams?|instructions?)|user (?:manuals?|guides?)|manuals?|data ?sheets?|spec(?:ification)? sheets?|cut ?sheets?|instruction sheets?|documentation|brochures?)\b/i;
const WANTS_FAMILY =
  /\b(product famil(?:y|ies)|this famil(?:y|ies)|the famil(?:y|ies)|same famil(?:y|ies)|product lines?|product range|this range|the range|this series|the series|lead products?|main products|core products|flagship|rest of the (?:family|range|line|series)|other (?:products|models) in)\b/i;

export function productAskOf(question: string): ProductAsk | null {
  const q = String(question ?? '');
  if (comparesProducts(q) && comparedProducts(q)) return 'comparison';
  if (asksProductLifecycle(q)) return 'lifecycle';
  if (WANTS_DOCUMENTS.test(q)) return 'documents';
  if (WANTS_FAMILY.test(q)) return 'family';
  return null;
}

// the two things set against each other, so the heading and the search name both sides where the classifier keeps only the first
const BETWEEN = /\b(?:difference|differences) between\s+(.+?)\s+and\s+(.+?)\s*[?.!]*$/i;
const VERSUS = /^(?:.*?\b(?:compare|comparing)\s+)?(.+?)\s+(?:vs\.?|versus|compared (?:with|to)|against|or)\s+(.+?)\s*[?.!]*$/i;
const COMPARE_AND = /\bcompare\s+(.+?)\s+(?:and|with|to)\s+(.+?)\s*[?.!]*$/i;

export function comparedProducts(question: string): [string, string] | null {
  const q = String(question ?? '').trim();
  const m = BETWEEN.exec(q) ?? COMPARE_AND.exec(q) ?? (/\b(vs\.?|versus|compared (with|to))\b/i.test(q) ? VERSUS.exec(q) : null);
  if (!m) return null;
  const a = tidySide(m[1]);
  const b = tidySide(m[2]);
  return a && b && a.toLowerCase() !== b.toLowerCase() ? [a, b] : null;
}

function tidySide(side: string): string {
  return side
    .split(/[.?!;:](?:\s|$)/)[0]
    .split(
      /,?\s+(?:and\s+)?(?=(?:under what circumstances|when (?:should|would|to)|which (?:one|should|would|is better)|what (?:would|should)|can you recommend)\b)/i,
    )[0]
    .replace(/^(?:the|a|an)\s+/i, '')
    .replace(/\s+(?:for (?:me|us)|please|products?)$/i, '')
    .trim();
}

const GOES_WITH =
  /\b(complementary|complements?|adjacent (?:items?|products?|lines?)|go(?:es)? (?:with|alongside)|pair(?:ed)? with|sell (?:with|alongside)|recommend (?:with|alongside)|accessor(?:y|ies)|add[- ]?ons?|attach(?:ment)? products?|upsell|cross[- ]?sell)\b/i;

export function asksWhatGoesWith(question: string): boolean {
  return GOES_WITH.test(String(question ?? ''));
}

const AN_ACCOUNT_MEANT = /\b(they|them|their|theirs|this (?:account|customer|client)|that (?:account|customer|client)|the account)\b/i;

export function pointsAtAnAccount(question: string): boolean {
  return AN_ACCOUNT_MEANT.test(String(question ?? ''));
}

const DESCRIBED_CUSTOMER =
  /(?:^|[.!?]\s+|\b(?:my|a|one|our)\s+)(?:customer|client|contractor|installer|integrator|builder)\b(?:\s+(?:i|we)\s+(?:work with|sell to|deal with|have))?\s+(?:buys|is buying|orders|purchases|uses)\b/i;

export function describesACustomer(question: string): boolean {
  return DESCRIBED_CUSTOMER.test(String(question ?? '').trim());
}

export interface HeldProduct {
  subject: string;
  maker: string | null;
}

// a model or part number, letters and digits in one word, which on voice comes with no need named and would be swept for company news, finding nothing
const A_MODEL = /\b(?=[a-z-]*\d)(?=[\d-]*[a-z])[a-z\d]+(?:-[a-z\d]+)*\b/i;

export function namesAModel(question: string): boolean {
  return String(question ?? '')
    .split(/\s+/)
    .some((w) => {
      const word = w.replace(/^[^a-z\d]+|[^a-z\d]+$/gi, '');
      return word.length >= 3 && A_MODEL.test(word) && !/^\d+(?:st|nd|rd|th|s|k|m|am|pm)$/i.test(word);
    });
}

// only a question about the distributor's own shelves stays availability, since an install-time question read as supply has its timing claim refused
export function correctedNeeds(needs: ResearchNeeds, question: string): ResearchNeeds {
  if (needs !== 'people' && asksProductLifecycle(question)) return 'technical';
  if (needs === 'background' && (asksAboutTheSpec(question) || productAskOf(question) !== null || namesAModel(question)))
    return 'technical';
  if (needs !== 'availability') return needs;
  if (asksOurSupply(question)) return needs;
  return 'technical';
}

export function needsSupplyConfirmation(needs: ResearchNeeds, question: string): boolean {
  return asksProductLifecycle(question) ? DISTRIBUTOR_SUPPLY.test(question) : needs === 'availability';
}

export const RESEARCH_OFF = 'Looking things up outside your own data is not switched on yet, so I would rather say so than guess.';

export const NARROW_TO_SITE = 'That is the company as a whole. Tell me which site you are visiting and I will look at the people there.';
