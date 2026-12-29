const CALL_PREP =
  /\bquestions? (?:to ask|i should ask|should i ask|i could ask|i can ask|to put to)\b|\bwhat (?:should|could|do) i (?:ask|say|bring up|raise|talk (?:to them |with them )?about)\b|\bactions? (?:i should take|to take|should i take|i could take)\b|\bwhat should i do (?:after|afterwards?|next)\b|\bnext steps?\b/i;

export function asksForCallPrep(text: string): boolean {
  return CALL_PREP.test(String(text ?? ''));
}

const HOW_TO_RAISE =
  /\bhow (?:would|could|can|do|should|might|will|to) (?:i |we )?(?:go about )?(?:increas\w*|grow\w*|rais\w*|improv\w*|boost\w*|lift\w*|win\w* back|get (?:more|back)|push\w* up|driv\w* up)\b/i;

// asked of an account, how to raise a figure wants the steps, and their whispers alone only say where the figure stands
export function asksHowToRaise(text: string): boolean {
  return HOW_TO_RAISE.test(String(text ?? ''));
}

const HOW_TO_WORK =
  /\bhow (?:would|could|can|do|should|might|to) (?:i |we )?(?:best )?(?:work|approach|crack|break into|get into|get in with|win over|handle|tackle)\b(?! out)|\bstruggl\w* (?:to|with) (?:get(?:ting)? (?:into|in with|anywhere with)|crack\w*|break\w* into|win\w* (?:over )?)/i;

// asked how to work an account, the rep wants the steps, and the briefing alone says what is there but not what to do with it
export function asksHowToWork(text: string): boolean {
  return HOW_TO_WORK.test(String(text ?? ''));
}

const PRICE_OBJECTION =
  /\b(?:prices?|pricing|quotes?)\b[^.?!]{0,30}\b(?:too high|too much|too expensive|not competitive|uncompetitive|higher than|more than (?:the |a )?(?:competitor|competition|others?))\b|\btoo expensive\b|\bcheaper (?:elsewhere|somewhere else|from)\b|\bbetter (?:price|deal) (?:elsewhere|from)\b|\bbeat (?:our|your|my) price\b/i;

// the customer pushing back on price wants an answer to the objection, and a list of where margin is short reads as raise it
export function asksAboutPriceObjection(text: string): boolean {
  return PRICE_OBJECTION.test(String(text ?? ''));
}

export const OBJECTION_NOTE =
  'The steps and the question are my suggestions, drawn from the lines above and general sales practice rather than taken from their data.';

export const HOW_TO_NOTE =
  'The steps and questions are my suggestions, drawn from the lines above and general sales practice rather than taken from their data.';

const RISK_ASKED = /\brisks?\b|\brisky\b|\bexposure\b|\bvulnerab\w*/i;

export function asksAboutRisk(text: string): boolean {
  const t = String(text ?? '');
  return RISK_ASKED.test(t) && !/\bpricing risk\b/i.test(t);
}

export const RISKS_HEADING = 'Risks';
export const NO_RISKS = 'Nothing in their data stands out as a risk.';

// written in code from their own lines, so a risk is never the model's reading
export function riskLines(texts: readonly string[]): { lines: string[]; from: string[] } {
  const lines: string[] = [];
  const from: string[] = [];
  const add = (line: string, source: string): void => {
    lines.push(line);
    if (!from.includes(source)) from.push(source);
  };
  for (const t of texts) {
    const share = /largest product category is (.+?), which were (\d+)% of their total purchases/i.exec(t);
    if (share && Number(share[2]) >= 70)
      add(`Concentration: ${share[1]} is ${share[2]}% of what they buy, so one line slipping moves the whole account.`, t);
    // the served text says "none" where their whisper said "0", so both are read as none
    const frequent = /(\d[\d,]*|none) were purchased frequently/i.exec(t);
    if (frequent && (/none/i.test(frequent[1]) || Number(frequent[1].replace(/,/g, '')) === 0))
      add('No repeat buying: none of their items is bought frequently, so nothing ties them to you from one month to the next.', t);
    if (/\bDOWN from\b/.test(t)) add('Falling sales: they are buying less than the year before.', t);
    const margin = /Gross profit average was (-?[\d.]+%), below our average of (-?[\d.]+%)/i.exec(t);
    if (margin) add(`Thin margin: ${margin[1]} against ${margin[2]} for their type.`, t);
    const active = /active (?:accounts for|in) (\d+) of the last 8 quarters/i.exec(t);
    if (active && Number(active[1]) < 6) add(`Patchy buying: active in ${active[1]} of the last 8 quarters.`, t);
  }
  return { lines, from };
}

export interface CallPrepDraft {
  questions: string[];
  actions: string[];
}

export const CALL_PREP_N = 3;

export const CALL_PREP_FACTS = 5;

export const CALL_PREP_NOTE = 'The questions and actions are my suggestions, drawn from the lines above rather than taken from their data.';
export const PRICE_EVIDENCE_NOTE =
  'These are what their data shows about price. It holds what each line sold for and cost, not why either moved, so a supplier cost rise is not something it can show.';
export const QUESTION_NOTE = 'The question is my suggestion, drawn from the lines above rather than taken from their data.';
export const PRODUCT_TYPES_NOTE =
  'The public information comes from the linked pages, the account lines from your own figures, and the product types are my inference from the two.';

export const BIGGEST_ISSUE = 'Biggest issue';

export const CALL_PREP_BRIEF = [
  'You prepare a distributor sales rep for their next call with ONE account, from the facts supplied and nothing else.',
  `Write exactly ${CALL_PREP_N} questions the rep can ask the customer and exactly ${CALL_PREP_N} actions the rep can take after the call.`,
  'Each question and each action must rest on one of the supplied facts, and must name what it rests on in plain words (a product line, a drop, a gap), but never restate the fact as a figure.',
  'Use no figures at all. No amounts, percentages, counts or dates, since the facts are shown to the rep beside what you write.',
  'Never claim to know why the customer bought, stopped or changed anything, what they think, or who else they buy from. Where the reason is unknown, ask it as a question.',
  'Questions are put to the customer: open, specific and short. Actions are things the rep does: specific and doable within a week.',
  'Never use a long dash of any kind. The only dash allowed is the plain hyphen.',
  'Return strict JSON: { "questions": string[], "actions": string[] }.',
].join('\n');

// sent only beside a marked line, since on a briefing with none the model takes the label for a heading to write and the drop rule for every line
const ISSUE_RULES = [
  `The fact that starts "${BIGGEST_ISSUE}:" is the account's largest problem, so the first question and the first action rest on it. Never write the words "${BIGGEST_ISSUE}" yourself.`,
  'Where that problem is a line that fell or stopped, the question names the line and asks about causes the rep can check: whether they now buy it direct or from another supplier, whether a job or project ended, whether another product replaced it, or whether price moved them. Never ask only what changed in their needs.',
].join('\n');

const HOW_TO_RULE = [
  'The rep asked how to do something for this account. The actions are the steps that do it, in the order to take them, the first answering the question most directly, and each saying what to change and where (a line, a set of items, a kind of order), not only what to look at.',
  'Here, draw on general distributor sales practice for how to move the figure asked about, choosing what fits it: for margin or gross profit, price files, customer agreements, freight and order minimums; for sales or range, quoting the lines they could buy, the items that go with what they already buy, and stocking or replenishment programmes. Apply it to the lines in the facts, so each step still rests on one fact, and keep it to what a rep can do.',
  'Follow the direction each fact gives. Where a fact says a share or an amount should be higher than it is, the step raises it, never the reverse.',
].join('\n');

const OBJECTION_RULE = [
  'The customer told the rep our prices are too high, and the rep wants to know how to answer that. The actions are what the rep says and does to answer the objection, in the order to take them, the first answering it most directly.',
  "Each fact names a product group or an item where this account's margin is below the margin at its model price, or below what accounts like them typically pay: it means they already buy that line more cheaply than the model or than accounts like them. Where a fact shows that, the first step tells the rep to make that point to the customer, naming the line.",
  'Then draw on general distributor sales practice for a price objection: find out which items and whose quote they mean, compare like for like, and set out what the price carries, such as stock held for them, delivery and service. Never advise raising their prices, cutting them across the board, or matching a quote nobody has seen.',
  'The questions are put to the customer and help the rep find out what is behind the objection.',
].join('\n');

export function callPrepBrief(facts: readonly string[], how = false, objection = false): string {
  const rules = [
    CALL_PREP_BRIEF,
    ...(facts.some((f) => f.startsWith(`${BIGGEST_ISSUE}:`)) ? [ISSUE_RULES] : []),
    ...(objection ? [OBJECTION_RULE] : how ? [HOW_TO_RULE] : []),
  ];
  return rules.join('\n');
}

const PRODUCT_TYPES =
  /\brecommend\b|\bsuggest\b|\bwhat (?:products?|product types?|product lines?|lines?) (?:could|should|can|might) (?:i|we) (?:sell|offer|pitch|raise)\b|\bhypothes[ie]s\b|\bcombin\w*\b[^.?]*\b(?:account|our|their)\s+(?:account\s+)?(?:data|figures)\b/i;

export function asksForProductTypes(text: string): boolean {
  return PRODUCT_TYPES.test(String(text ?? ''));
}

export interface ProductTypePick {
  group: string;
  why: string;
}

export const PRODUCT_TYPES_N = 3;

const FEWER_ASKED = /\b(one|two|1|2)\s+(?:[\w-]+\s+){0,3}(?:hypothes[ie]s|product types?|product lines?|lines|ideas|recommendations?)\b/i;

export function productTypesAsked(text: string): number {
  const m = FEWER_ASKED.exec(String(text ?? ''));
  if (!m) return PRODUCT_TYPES_N;
  return /^(one|1)$/i.test(m[1]) ? 1 : 2;
}

export const PRODUCT_TYPE_BOUGHT_N = 15;
export const PRODUCT_TYPE_GAPS_N = 25;

export const PRODUCT_TYPES_BRIEF = [
  "A distributor sales rep has public findings about one of their accounts and that account's product lines from their own data.",
  `Choose exactly ${PRODUCT_TYPES_N} product lines to raise with the account, ONLY from the lines supplied, spelled exactly as supplied.`,
  'Prefer lines the account buys nothing in where a finding gives a reason they would need it; a line they already buy may be chosen where a finding points to more of it.',
  'For each, give one sentence of why that links a specific public finding (a market, a project, a location, a facility) to the line. Say it as your inference, never as fact.',
  'Use no figures at all. No amounts, percentages, counts or dates.',
  'Never name a manufacturer, and never claim who the account buys from now.',
  'Never use a long dash of any kind. The only dash allowed is the plain hyphen.',
  'Return strict JSON: { "picks": [ { "group": string, "why": string } ] }.',
].join('\n');

const SEPARATE_KINDS = /\bgeneral (?:[\w-]+ )?knowledge\b|\bseparat\w*\b|\binferences?\b/i;

export function asksToSeparateKinds(text: string): boolean {
  return SEPARATE_KINDS.test(String(text ?? ''));
}

const RANK_AND_EXPLAIN =
  /\b(?:rank|top\s+(?:two|three|five|\d))\b[^?]*\b(?:explain|evidence|why)\b|\b(?:explain|evidence|why)\b[^?]*\b(?:rank|top\s+(?:two|three|five|\d))\b/i;

export function asksToRankAndExplain(text: string): boolean {
  return RANK_AND_EXPLAIN.test(String(text ?? ''));
}

export interface MissingLinePick {
  group: string;
  general: string;
  fit: string;
}

export const MISSING_LINES_N = 3;
export const MISSING_LINES_NOTE =
  'The account lines come from your own figures, what each line is used for is general trade knowledge rather than their data, and why it fits them is my inference from the two.';
export const MISSING_LINES_BASIS = 'Their own figures, with general trade knowledge';

export const MISSING_LINES_BRIEF = [
  'A distributor sales rep asks which product lines one account buys nothing in could fit it, and wants account data, general knowledge and inference kept apart.',
  `Choose up to ${MISSING_LINES_N} lines ONLY from the lines they buy nothing in, spelled exactly as supplied, the ones that best fit an account of the customer type given.`,
  'For each, "general" is one sentence of general electrical distribution knowledge: what the line is used for and by whom. Say nothing about this account in it.',
  'For each, "fit" is one sentence on why it could fit this account, drawing on its customer type and the lines it already buys. Say it as your inference, never as fact.',
  'Use no figures at all. No amounts, percentages, counts or dates.',
  'Never name a manufacturer, and never claim who the account buys from now or why it does not buy a line.',
  'Never use a long dash of any kind. The only dash allowed is the plain hyphen.',
  'Return strict JSON: { "picks": [ { "group": string, "general": string, "fit": string } ] }.',
].join('\n');

export function missingLinesFrom(raw: unknown, gaps: readonly string[]): MissingLinePick[] {
  const list = (raw as { picks?: unknown })?.picks;
  if (!Array.isArray(list)) return [];
  const byName = new Map(gaps.map((g) => [g.toLowerCase(), g]));
  const out: MissingLinePick[] = [];
  for (const p of list) {
    const x = p as Partial<MissingLinePick>;
    const group = byName.get(
      String(x?.group ?? '')
        .trim()
        .toLowerCase(),
    );
    const general = String(x?.general ?? '').trim();
    const fit = String(x?.fit ?? '').trim();
    if (!group || !general || !fit || out.some((o) => o.group === group)) continue;
    out.push({ group, general, fit });
    if (out.length === MISSING_LINES_N) break;
  }
  return out;
}

export function picksFrom(raw: unknown, offered: readonly string[]): ProductTypePick[] {
  const list = (raw as { picks?: unknown })?.picks;
  if (!Array.isArray(list)) return [];
  const byName = new Map(offered.map((g) => [g.toLowerCase(), g]));
  const out: ProductTypePick[] = [];
  for (const p of list) {
    const group = byName.get(
      String((p as ProductTypePick)?.group ?? '')
        .trim()
        .toLowerCase(),
    );
    const why = String((p as ProductTypePick)?.why ?? '').trim();
    if (!group || !why || out.some((o) => o.group === group)) continue;
    out.push({ group, why });
    if (out.length === PRODUCT_TYPES_N) break;
  }
  return out;
}

const escapeName = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// a digit licenses only the name it sits in, "2 Pole Breakers" whole or a word like "3-Phase", never a loose "$2" or "2%" beside it
function namesTakenOut(names: readonly string[]): RegExp[] {
  const whole = names.map((n) => n.trim()).filter((n) => /\d/.test(n));
  const words = whole.flatMap((n) => n.split(/\s+/)).filter((w) => /\d/.test(w) && /[A-Za-z]/.test(w));
  return [...new Set([...whole, ...words])]
    .sort((a, b) => b.length - a.length)
    .map((n) => new RegExp(`(?<![A-Za-z0-9$])${escapeName(n)}(?![A-Za-z0-9%])`, 'gi'));
}

export function withoutFigures(items: readonly unknown[], names: readonly string[] = []): string[] {
  const taken = namesTakenOut(names);
  return items
    .map((s) => String(s ?? '').trim())
    .filter((s) => s.length > 0 && !/\d/.test(taken.reduce((left, re) => left.split(re).join(' '), s)));
}
