import {
  accountsNoted,
  asksForPublished,
  asksOneAngle,
  asksWhereTheyAre,
  companyNamedIn,
  companyNotLookedUp,
  companyPlanQuestion,
  companyTown,
  makersQuestionFor,
  manufacturerOf,
  mentionsName,
  nameIsAMeasure,
  namesAMaker,
  NEEDS_AN_ACCOUNT,
  OUTSIDE_SCOPE,
  ownAccountChoice,
  severalAccountsChoice,
  whichCompanyAsked,
  withoutWhichCompany,
  withTheFullName,
  nameTheAnswerGave,
  nearNamedProfile,
  WHERE_ARE_YOU,
} from '@nudge/shared';
import type { ConversationState, CustomerRef, IntentName } from '@nudge/shared';
import { outsideTheirBook } from './in-their-book';
import { askBeforeTheWeb } from './web-ask';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import { repWords } from './pipeline-result';
import type { PipelineResult } from './pipeline-result';
import { say, shownName } from './answer-shapes';
import { ASKS_THE_MAKER, itemCodeAsked } from './words';

// the market for words that start account names is the trade, unless it is their market
const NAMES_A_MARKET = /\b(?<!their\s)(?:market|industry|sector|trade)s?\b/i;

// a rep who asked about "the WeatherTech facility in Bolingbrook, IL" has the town in the name already, and saying it again reads as a fault
export function namesTheTown(name: string, town: string): boolean {
  const city = town.split(',')[0].trim().toLowerCase();
  return city.length > 0 && new RegExp(`\\b${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(name.toLowerCase());
}

// their account names are kept out of a web search, every one the conversation has named too, since the rewrite carries one in from an earlier question
export function namesKeptOut(state: ConversationState, named: readonly (string | null | undefined)[]): (string | null | undefined)[] {
  return [...named, ...accountsNoted(state)];
}

// asked before the search, which otherwise settles on a town of its own and answers for a rep who isn't there
export async function whereTheyAre(t: RoutedTurn): Promise<PipelineResult> {
  const { state, annotate, resuming, text } = t;
  state.pendingFollowUp = null;
  state.pendingClarification = { question: WHERE_ARE_YOU, expecting: 'place', originalText: resuming?.originalText ?? text };
  state.clarifyStreak += 1;
  t.deps.stateStore.save(state);
  annotate('the question depends on where the rep is and names no place, so the place was asked before anything was searched');
  return finishTurn(t, 'clarify', null, WHERE_ARE_YOU, [], null, null, null);
}

export async function fromTheTrade(
  t: RoutedTurn,
  why: string,
  outside: string | null = null,
  lookedFor: string | null = null,
): Promise<PipelineResult> {
  const { scope, state, earlierAsked, timed, annotate, turn, resuming, inPlay, sourceChosen, qualified } = t;
  // a source or a qualifier already chosen resumes the question held, and the reply is only the choice
  const text = sourceChosen || qualified ? t.askedText : t.text;
  const { resolver, answers, stateStore } = t.deps;
  const whichSource = (theirs: CustomerRef, why: string): Promise<PipelineResult> => {
    const q = ownAccountChoice(theirs.name);
    state.activeCustomer = theirs;
    state.pendingFollowUp = null;
    state.pendingClarification = {
      question: q,
      expecting: 'source',
      candidates: [theirs.name],
      originalText: resuming?.originalText ?? text,
    };
    state.clarifyStreak += 1;
    stateStore.save(state);
    annotate(why);
    return finishTurn(t, 'clarify', null, q, ['Their figures', 'What is published'], null, null, null);
  };
  // one of the rep's accounts named in lower case, which the model can read as the trade and answer with unrelated advice
  const published = asksForPublished(text) || sourceChosen === 'published';
  const theirs = published ? null : await resolver.accountNamedIn(text, scope).catch(() => null);
  if (theirs)
    return whichSource(
      theirs,
      `"${theirs.name}" in the words is one of their accounts, so which source was asked rather than the trade answered`,
    );
  const several =
    published || outside || NAMES_A_MARKET.test(text) ? null : await resolver.accountsStartedBy(text, scope).catch(() => null);
  if (several) {
    const q = severalAccountsChoice(
      several.accounts.map((a) => a.name),
      several.words,
    );
    state.pendingFollowUp = null;
    state.pendingClarification = {
      question: q,
      expecting: 'source',
      candidates: [several.words],
      several: several.words,
      originalText: resuming?.originalText ?? text,
    };
    state.clarifyStreak += 1;
    stateStore.save(state);
    annotate(
      `"${several.words}" starts ${several.accounts.length} of their account names, so which source was asked rather than the trade answered`,
    );
    return finishTurn(t, 'clarify', null, q, ['Their figures', 'What is published'], null, null, null);
  }
  const unasked = outside ? await askBeforeTheWeb(t, outside, true) : null;
  if (unasked) return unasked;
  if (!outside && !t.voice && asksWhereTheyAre(text)) return whereTheyAre(t);
  // an account whose name is part of the outside company's, as EMCOR in "EMCOR / CTSI", is left in, or the question asks about "this customer / CTSI"
  const names = namesKeptOut(
    state,
    outside ? [inPlay?.name] : [state.activeCustomer?.name, turn.customerName, turn.classification.entities.customerName],
  ).filter((n) => !outside || !n || !outside.toLowerCase().includes(n.trim().toLowerCase()));
  const standalone =
    t.makersOf && !outside
      ? makersQuestionFor(t.makersOf, null)
      : await timed('classify', 'ok', () => answers.standaloneQuestion(text, earlierAsked, names));
  // the rewrite spells out an account the rep misspelled past the typo pass, and searched under that name the web finds a stranger
  const respelt = outside || published || standalone === text ? null : await resolver.accountNamedIn(standalone, scope).catch(() => null);
  if (respelt)
    return whichSource(
      respelt,
      `the question read back as "${standalone}" names ${respelt.name}, one of their accounts, so which source was asked rather than the trade answered`,
    );
  const asked = outside ? companyPlanQuestion(withTheFullName(standalone, outside), shownName(outside)) : standalone;
  if (asked !== text) annotate(`asked the trade "${asked}", with its subject carried from earlier in the conversation`);
  const askThem = turn.classification.asksWhatToAsk === true;
  if (askThem)
    annotate('read as asking what to ask the customer or how to sell to them, so the trade answer ends on questions for the customer');
  const plan = await timed('answer_gen', 'ok', () => (outside ? answers.searchedIndustry(asked) : answers.industry(asked, askThem)));
  if (!plan) {
    const line = companyNotLookedUp(shownName(outside ?? ''));
    state.activeCustomer = null;
    state.pendingFollowUp = null;
    state.pendingClarification = null;
    state.outsideCompany = outside;
    state.tradeAsked = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    annotate(`the web search for ${outside} came back with nothing, so it was said and no profile or plan was written from memory`);
    return finishTurn(
      t,
      'answered',
      { spoken: line, written: line, factualClaims: [], suggestedTalkingPoints: [] },
      null,
      [],
      null,
      null,
      null,
    );
  }
  // the search can profile a company a letter or two off the one asked, and a plan for it read under the name asked looks right
  const near = outside ? nearNamedProfile(outside, plan.written) : null;
  const shown = near ?? (outside ? shownName(outside, plan.written) : '');
  const town = outside ? companyTown(plan.written) : null;
  const lead = outside
    ? `${shown}${town && !namesTheTown(shown, town) ? ` in ${town}` : ''} isn't one of your accounts, so this is from their published pages.`
    : null;
  const said = lead ? { ...plan, spoken: `${lead} ${plan.spoken}`, written: `${lead}\n\n${plan.written}` } : plan;
  annotate(why);
  // a product the qualifier asked about or just looked up is never a company to hold in place of the account
  const aProduct = Boolean(t.qualified) || (lookedFor !== null && lookedFor === state.heldProduct?.subject);
  // a company the model looked for, typed too loosely to search for as one, is still who "them" means next once the answer writes it as a name
  const answeredAs = !outside && lookedFor && !aProduct && !namesAMaker(lookedFor) ? nameTheAnswerGave(lookedFor, plan.written) : null;
  const heard = answeredAs && !namesAMaker(answeredAs) && (await outsideTheirBook(t.deps, answeredAs, scope)) ? answeredAs : null;
  if (heard) annotate(`the answer is about ${heard}, which is not one of their accounts, so it is who "them" means next`);
  // the rep has moved to a company outside the book, so "who are they" next means it and not an account left in play
  if (outside || heard) {
    state.activeCustomer = null;
    state.pendingFollowUp = null;
  }
  // a question for the rep is asked of the rep before the plan, and never left where a question for the customer belongs
  const meant = outside ? whichCompanyAsked(said.written) : null;
  if (outside && meant) {
    const held = { ...said, spoken: withoutWhichCompany(said.spoken), written: withoutWhichCompany(said.written) };
    state.heldCompanyAnswer = { company: outside, meant, answer: held };
    state.outsideCompany = null;
    state.pendingClarification = null;
    annotate(`the search was not sure it had the company meant, so ${meant} was put to the rep before the plan`);
    stateStore.save(state);
    return finishTurn(t, 'clarify', null, `Did you mean ${meant}?`, [meant], null, null, null);
  }
  if (outside && near) {
    const profiled = `${near}${town && !namesTheTown(near, town) ? ` in ${town}` : ''}`;
    state.heldCompanyAnswer = { company: near, meant: profiled, answer: said };
    state.outsideCompany = null;
    state.pendingClarification = null;
    annotate(`the profile found is of ${near}, not ${outside} as asked, so it was put to the rep before the plan`);
    stateStore.save(state);
    return finishTurn(t, 'clarify', null, `Did you mean ${profiled}?`, [profiled], null, null, null);
  }
  state.outsideCompany = outside ?? heard;
  state.tradeAsked = outside || heard ? null : asked;
  state.pendingClarification = null;
  state.clarifyStreak = 0;
  stateStore.save(state);
  return finishTurn(t, 'answered', said, null, [], null, null, null);
}

export async function isWork(t: RoutedTurn): Promise<boolean> {
  const { text, earlierAsked, timed } = t;
  const { answers } = t.deps;
  return (await timed('classify', 'ok', () => answers.workReading(text, earlierAsked))) === 'work';
}

export async function carriedCompany(t: RoutedTurn): Promise<PipelineResult | null> {
  const { text, intent, carried } = t;
  if (
    carried &&
    (NEEDS_AN_ACCOUNT.has(intent) ||
      intent === 'recommendation' ||
      intent === 'clarification_required' ||
      ((intent === 'research' || intent === 'industry_knowledge') && !asksOneAngle(text)))
  )
    return fromTheTrade(
      t,
      `"${carried}" was answered about last turn and is still the subject, so it was planned for from what is published`,
      carried,
    );
  return null;
}

const MAKER_FROM = new Set<IntentName>(['industry_knowledge', 'research', 'unsupported_request', 'clarification_required']);

// one of their own item codes names a maker only through the prefix map, and searched as a bare number it finds some other company's part
export async function itemMaker(t: RoutedTurn): Promise<PipelineResult | null> {
  const { scope, text, state, timed, annotate, intent, inPlay } = t;
  const { tools, stateStore } = t.deps;
  const asked = MAKER_FROM.has(intent) && ASKS_THE_MAKER.test(text) ? itemCodeAsked(text) : null;
  if (!asked) return null;
  const history = inPlay
    ? await timed('tool', 'ok', () => tools.runHistory({ customer: inPlay, scope, itemCode: asked.code, invoiceNumber: null })).catch(
        () => null,
      )
    : null;
  const bought = history?.status === 'ok' ? history.list : null;
  const maker = manufacturerOf(asked.code);
  // a code with letters and no known prefix, or a bare number nobody in play bought, may be a maker's own part number, which the search is for
  if (!bought && !maker && !(asked.named && /^\d+$/.test(asked.code))) return null;
  const who = maker
    ? `By your item code, ${asked.code} is from ${maker.manufacturer}.`
    : `Item ${asked.code} is one of your own item codes, and it doesn't say who makes it, so I can't name a brand.`;
  const when = bought && inPlay && bought.items[0] ? bought.items[0].label : null;
  const last = (on: string | null) => (on ? ` ${inPlay?.name ?? ''} last bought it on ${on}.` : '');
  annotate(
    `asked who makes item ${asked.code}, answered from the prefix map${bought ? ' and their order history' : ''} rather than searched for`,
  );
  state.pendingClarification = null;
  state.clarifyStreak = 0;
  stateStore.save(state);
  return finishTurn(
    t,
    'answered',
    // an invoice number read aloud is noise, so it stays on screen
    {
      ...say(`${who}${last(when)}`),
      spoken: `${who}${last(when?.replace(/\s*\(invoice [^)]*\)$/, '') ?? null)}`,
      // the rep heard the maker asked about, so the code itself is never read back
      spokenItems: [
        { shown: `Item ${asked.code}`, said: 'That item' },
        { shown: asked.code, said: 'that item' },
      ],
    },
    null,
    [],
    bought?.asOf ?? null,
    bought ? 'GetInvoiceOrSkuHistory' : null,
    bought && inPlay ? inPlay.custId : null,
  );
}

export async function tradeKnowledge(t: RoutedTurn): Promise<PipelineResult | null> {
  const { deps, scope, voice, turn, intent } = t;
  if (intent === 'industry_knowledge') {
    // a company filed as a trade question is still outside the book, and the model's name wins where typed whole, as "a and b electric" parses to "b electric"
    const said = repWords(t.qualified ? t.askedText : t.text, voice);
    const typedWhole = turn.customerName && said.toLowerCase().includes(turn.customerName.toLowerCase()) ? turn.customerName : null;
    const named =
      said && !namesAMaker(said) && !asksOneAngle(said)
        ? (typedWhole ?? companyNamedIn(said) ?? (turn.customerName && mentionsName(said, turn.customerName) ? turn.customerName : null))
        : null;
    const company = named && !nameIsAMeasure(said, named) ? named : null;
    if (company && (await outsideTheirBook(deps, company, scope)))
      return fromTheTrade(t, `"${company}" is not one of their accounts, so profiled and planned for from what is published`, company);
    const subject = turn.classification.researchSubject ?? null;
    const lookedFor = said && !company && !nameIsAMeasure(said, subject) ? subject : null;
    return fromTheTrade(t, 'answered from general trade knowledge, with no source and no figure of theirs', null, lookedFor);
  }
  return null;
}

const RULE_FOR_LATER =
  /\bfor the rest of (?:the|this|our) (?:chat|conversation|session)\b|\bfrom (?:now on|here on)\b|\b(?:in|to|for) (?:every|each|all) (?:of )?(?:your |my |the )?(?:answers?|repl(?:y|ies)|responses?)\b/i;

// a rule for every later answer isn't a question, and the trade model handed one agrees to it in its own words
export function setsARuleForLaterAnswers(text: string): boolean {
  return RULE_FOR_LATER.test(text);
}

export async function unsupportedRequest(t: RoutedTurn): Promise<PipelineResult | null> {
  const { state, intent } = t;
  const { stateStore } = t.deps;
  if (intent === 'unsupported_request') {
    if (!setsARuleForLaterAnswers(t.text) && (await isWork(t)))
      return fromTheTrade(t, 'declined by the classifier, and read as a work question, so answered as general knowledge');
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'unsupported', say(OUTSIDE_SCOPE), null, [], null, null, null);
  }
  return null;
}
