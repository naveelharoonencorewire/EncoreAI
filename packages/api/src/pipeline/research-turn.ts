import { reportProgress } from '../common/progress';
import {
  aKindOfProduct,
  asksAboutPayback,
  asksAMarketFigure,
  asksForProductTypes,
  asksForPublished,
  asksAPublicFact,
  asksNearAPlace,
  asksWhereTheyAre,
  asksHowItSells,
  asksHowToSellIt,
  asksOneAngle,
  choseTheirFigures,
  clarifyQuestion,
  correctedNeeds,
  makerSaidAloud,
  namesAMaker,
  nameTheAnswerGave,
  namesAModel,
  namesTheDistributor,
  needsSupplyConfirmation,
  NARROW_TO_SITE,
  NOT_A_PRODUCT,
  NOTHING_FOUND,
  notOneOfTheirs,
  nothingPublishedOffer,
  ownAccountChoice,
  ownAccountWithoutFigures,
  partsListed,
  PRODUCT_TYPE_BOUGHT_N,
  PRODUCT_TYPE_GAPS_N,
  productAskOf,
  productSubject,
  readsAsACompany,
  RESEARCH_OFF,
  searchingPublished,
  sellerDomainFor,
  SELLING_ASIDE_HEADING,
  sellingQuestionFor,
  splitBasis,
  splitSources,
  subjectWasSaid,
  withSources,
} from '@nudge/shared';
import type { GeneratedAnswer, IntentName } from '@nudge/shared';
import { discardReport, hasPracticalComparisonPoint, reportableResearch, researchAnswer } from '../research/research-answer';
import { isBriefKindComparison } from '../research/web-search';
import { researchSections } from '../research/research-sections';
import { researchOutcome, researchTrace } from '../research/research-trace';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import { repWords } from './pipeline-result';
import type { PipelineResult } from './pipeline-result';
import { say } from './answer-shapes';
import { fromTheTrade, whereTheyAre } from './trade-turn';
import { outsideTheirBook } from './in-their-book';
import { askBeforeTheWeb } from './web-ask';
import { withoutPlantedLines } from '../research/addressed-to-ai';

const PARTS_FROM = new Set<IntentName>([
  'research',
  'industry_knowledge',
  'unsupported_request',
  'clarification_required',
  'recommendation',
]);

const REPLACEMENT_RECOMMENDATION = /\b(?:recommend\w*\b[^?.!,;]{0,45}\breplacements?|replacements?\b[^?.!,;]{0,45}\brecommend\w*)\b/i;
const COMPARISON_RECOMMENDATION = /\b(?:recommend|choose|pick|use) one (?:over|instead of|rather than) the other\s*[?.!]*$/i;

export async function listedParts(t: RoutedTurn): Promise<PipelineResult | null> {
  const { execute, sessionId, scope, text, correlationId, spans, state, annotate, intent } = t;
  const { stateStore } = t.deps;
  const parts = PARTS_FROM.has(intent) ? partsListed(text) : [];
  if (parts.length > 0) {
    const ask = asksHowToSellIt(text)
      ? ' Explain what it is, how it functions in real-world applications, why customers buy it, and how I can sell its features.'
      : '';
    const each = await Promise.all(
      parts.map((p, i) => execute(`${sessionId}#part${i}`, scope, `What is the ${p}?${ask}`, correlationId, spans)),
    );
    const sources = each.flatMap((r) => splitSources(r.answer?.written ?? '').sources);
    const sections = each.map((r, i) => {
      const body = splitBasis(splitSources(r.answer?.written ?? '').body)
        .body.replace(/^##\s+.*\n?/, '')
        .trim();
      return `## ${parts[i]}\n${body || 'Nothing found for this one.'}`;
    });
    const found = each.filter((r) => r.outcome === 'answered').length;
    const said = `I looked up all ${parts.length} parts and found ${found}. Each one is on screen with its sources.`;
    annotate(`a list of ${parts.length} parts, each asked on its own, ${found} answered`);
    state.clarifyStreak = 0;
    stateStore.save(state);
    const written = withSources(sections.join('\n\n'), sources);
    return finishTurn(
      t,
      'answered',
      { spoken: said, written, factualClaims: each.flatMap((r) => r.answer?.factualClaims ?? []), suggestedTalkingPoints: [] },
      null,
      [],
      null,
      null,
      null,
    );
  }
  return null;
}

export async function spelledLookupOffer(t: RoutedTurn): Promise<PipelineResult | null> {
  const { text, state, annotate, resuming, spelledLookup } = t;
  const { stateStore } = t.deps;
  if (spelledLookup.length > 0) {
    const opts = spelledLookup.map((c) => `${c.name} (${c.label})`);
    const q = clarifyQuestion(opts, opts.length);
    state.pendingClarification = { question: q, expecting: 'customer', candidates: opts, originalText: resuming?.originalText ?? text };
    stateStore.save(state);
    annotate(`the lookup names something close to ${spelledLookup.map((c) => c.name).join(', ')}, so it was offered back before searching`);
    return finishTurn(t, 'clarify', null, q, opts, null, null, null);
  }
  return null;
}

export async function researchTurn(t: RoutedTurn): Promise<PipelineResult | null> {
  const { scope, correlationId, voice, state, timed, mark, annotate, out, turn, intent, askedText, resuming, sourceChosen, productAsk } = t;
  // a qualifier or source pick resumes the question held, and "in general" or "yes" alone names nothing for the rules below to see
  const text = t.qualified || t.sourceChosen ? askedText : t.text;
  const { resolver, tools, answers, stateStore, research, findings, logger } = t.deps;
  // the second grounding regime, which never touches their figures and never resolves an account, so it runs before the account is needed
  if (intent === 'research') {
    const profiled = sourceChosen === 'published' && resuming?.profiled ? (resuming.orWeb ?? resuming.candidates?.[0] ?? null) : null;
    if (profiled)
      return fromTheTrade(
        t,
        `"${profiled}" was on its way to a profile when the web was asked about, so profiled and planned for on the yes`,
        profiled,
      );
    if (!t.voice && asksWhereTheyAre(text)) return whereTheyAre(t);
    if (asksNearAPlace(text))
      return fromTheTrade(t, 'who supplies near a place the rep named, answered from the trade with the suppliers commonly used there');
    if (asksAboutPayback(text)) return fromTheTrade(t, 'a payback sent to the published route, answered from the trade');
    if (asksAMarketFigure(text) && !namesAModel(text))
      return fromTheTrade(t, 'a published market figure, read at its publisher by the trade search');
    if (asksHowItSells(text) && !namesAMaker(text) && !namesAModel(text) && productAskOf(text) === null) {
      return fromTheTrade(t, 'a question about how a kind of product sells, answered from the selling framework rather than searched for');
    }
    const c = turn.classification;
    const heard = c.researchSubject ?? '';
    const heardNeeds = c.researchNeeds ?? 'background';
    const needs = correctedNeeds(heardNeeds, text);
    const askedAboutSupply = needsSupplyConfirmation(heardNeeds, text);
    const site = c.researchSite ?? null;
    const product = productSubject(heard);
    if (product?.isCategory) {
      state.clarifyStreak = 0;
      stateStore.save(state);
      mark('tool', 'ok', `"${heard}" is a category line, not a product, so nothing was searched for`);
      return finishTurn(t, 'not_found', say(NOT_A_PRODUCT), null, [], null, null, null);
    }
    if (!product && aKindOfProduct(heard, text) && !namesAMaker(text) && !namesAModel(text)) {
      return fromTheTrade(t, `"${heard}" is a kind of product in the words rather than a name, so answered from the trade`);
    }
    const known = product ? { customer: null } : await resolver.knownAccountOrNone(heard, scope);
    const withoutFigures = 'status' in known && known.status === 'no_figures' && known.customer ? known.customer : null;
    // a name several of their accounts share is still in the book, though it names none of them alone
    const shared = 'status' in known && known.status === 'ambiguous';
    // out loud the subject is the spoken model's own words and can name a company never said, so it's checked against the question, not a pick
    const modelAsked = voice?.asked || t.askedText || text;
    if (voice && !product && !known.customer && heard !== state.heldProduct?.subject && !subjectWasSaid(heard, modelAsked)) {
      annotate(`subject "${heard}" is not a name in "${modelAsked}", so nothing was searched for`);
      stateStore.save(state);
      return finishTurn(
        t,
        'clarify',
        null,
        `I heard that as ${heard}, which is not what you said. Say the name again and I will look it up.`,
        [],
        null,
        null,
        null,
      );
    }
    // more of their accounts share it than an offer lists, and the names are theirs, so more of the name is asked for and nothing goes to the web (D-296)
    if (shared && !product) {
      const q = clarifyQuestion([], known.totalMatches ?? known.candidates?.length ?? 0);
      state.pendingClarification = { question: q, expecting: 'customer', candidates: [], originalText: resuming?.originalText ?? text };
      state.clarifyStreak += 1;
      stateStore.save(state);
      annotate(
        `"${heard}" is shared by ${known.totalMatches ?? 'several'} of their accounts, more than an offer lists, so more of the name was asked for`,
      );
      return finishTurn(t, 'clarify', null, q, [], null, null, null);
    }
    if (voice && !product && known.customer && !asksForPublished(modelAsked) && choseTheirFigures(modelAsked)) {
      state.activeCustomer = known.customer;
      stateStore.save(state);
      annotate(`${known.customer.name} is theirs and the words asked for their figures, so nothing published was looked up or asked about`);
      return finishTurn(t, 'answered', say(''), null, [], null, null, null);
    }
    if (
      !product &&
      known.customer &&
      !withoutFigures &&
      needs === 'background' &&
      // the model tags a plain "tell me about" as the web too, so only the words decide that the published record was chosen
      !asksForPublished(askedText) &&
      !asksAPublicFact(askedText) &&
      sourceChosen === null
    ) {
      const q = ownAccountChoice(known.customer.name);
      state.activeCustomer = known.customer;
      state.pendingFollowUp = null;
      state.pendingClarification = {
        question: q,
        expecting: 'source',
        candidates: [known.customer.name],
        originalText: resuming?.originalText ?? text,
      };
      state.clarifyStreak += 1;
      stateStore.save(state);
      annotate(`"${known.customer.name}" is one of their accounts, so which source was asked rather than assumed`);
      return finishTurn(t, 'clarify', null, q, ['Their figures', 'What is published'], null, null, null);
    }
    const said = repWords(text, voice);
    // the spoken model writes a kind of business into the subject too, and only a name is a company to plan a call on
    const aCompany = !voice || readsAsACompany(heard);
    if (
      said &&
      aCompany &&
      !product &&
      !known.customer &&
      !shared &&
      heard &&
      needs === 'background' &&
      !site &&
      !asksOneAngle(said) &&
      !namesAMaker(said)
    ) {
      const own = await tools.distributorName().catch(() => null);
      // a typed subject is anything the classifier lifted out, so a code or a kind of product is answered from the trade once the model reads it so
      const reading = voice ? null : await timed('classify', 'ok', () => t.deps.classifier.readSubject(said, state));
      if (reading?.about === 'trade')
        return fromTheTrade(t, `"${heard}" names no company in the words, read by the model as the trade, so answered from the trade`);
      if (!(own && namesTheDistributor(heard, own)))
        return fromTheTrade(
          t,
          `"${heard}" is not one of their accounts and was asked about in general, so profiled and planned for`,
          heard,
        );
    }
    // a code or a standard filed as a spec runs the product search at its slowest, where the trade search reads the same pages inside its own limit
    if (said && !voice && !product && !productAsk && !known.customer && !shared && heard && needs === 'technical' && !site) {
      const plain = !namesAMaker(said) && !namesAModel(said);
      const reading = plain ? await timed('classify', 'ok', () => t.deps.classifier.readSubject(said, state)) : null;
      if (reading?.about === 'trade')
        return fromTheTrade(
          t,
          `"${heard}" was asked as a spec but names no product in the words, read by the model as the trade, so answered from the trade`,
        );
    }
    const subject = product?.searchFor ?? known.customer?.name ?? heard;
    const withoutFiguresSaid = (a: GeneratedAnswer): GeneratedAnswer => {
      if (!withoutFigures) return a;
      const lead = ownAccountWithoutFigures(withoutFigures.name);
      return { ...a, spoken: `${lead} ${a.spoken}`, written: `${lead}\n\n${a.written}` };
    };
    if (withoutFigures)
      annotate(`${withoutFigures.name} is theirs with no figures held, so what is published was looked up without asking which source`);
    const wholeCompany = needs === 'people' && !site;
    const startedLooking = Date.now();
    const onHeld = state.heldProduct?.subject === subject ? state.heldProduct : null;
    const maker = product?.manufacturer ?? makerSaidAloud(text)?.manufacturer ?? onHeld?.maker ?? null;
    const comparisonAsked = productAskOf(askedText) === 'comparison';
    const ask = needs === 'technical' ? (comparisonAsked ? 'comparison' : (productAskOf(text) ?? productAsk)) : null;
    const question = ask === 'comparison' && comparisonAsked ? askedText : text;
    const answeredRecommendation =
      (ask === 'lifecycle' && REPLACEMENT_RECOMMENDATION.test(question)) ||
      (ask === 'comparison' && COMPARISON_RECOMMENDATION.test(question));
    if (answeredRecommendation && !known.customer && !turn.customerName) {
      out.alsoAsked = out.alsoAsked.filter((followUp) => followUp.intent !== 'recommendation');
    }
    const sellingSoon = !known.customer && asksHowToSellIt(text) ? answers.industry(sellingQuestionFor(subject)).catch(() => null) : null;
    // a kind of business is no company and a maker's line is what the rep sells, so neither is said to be outside the book or taken as who "them" means
    const outsideTheBook =
      !product && !known.customer && !shared && needs !== 'technical' && readsAsACompany(subject) && !namesAMaker(subject);
    const unasked = outsideTheBook ? await askBeforeTheWeb(t, subject) : null;
    if (unasked) return unasked;
    reportProgress(searchingPublished(subject));
    // cut here as well as at the search, since a provider or a held row can hand over a claim that never passed it
    const found = withoutPlantedLines(
      await timed('tool', 'ok', () =>
        research.look({
          question,
          subject,
          needs,
          site,
          sellerDomain: sellerDomainFor(scope.tenantId),
          maker,
          ask,
          focused: c.researchScope === 'focused',
        }),
      ),
    );
    // a lower-case name kept for research is often misspelt, and the trade search reads past a spelling the lookup can't
    if (turn.keptByReading && found.findings.length === 0 && found.message !== RESEARCH_OFF && !product && !known.customer)
      return fromTheTrade(t, `nothing was found on "${heard}" as typed, so it went to the trade`, null, heard);
    const traced = {
      subject,
      needs,
      askedAboutSupply,
      findings: found.findings,
      now: new Date(),
      question,
      ask,
      focused: c.researchScope === 'focused',
    };
    state.heldProduct = needs === 'technical' && ask !== 'comparison' && !known.customer ? { subject, maker } : null;
    // since not_found covers four different things
    annotate(
      `${researchTrace({
        subject,
        heardNeeds,
        needs,
        maker,
        findings: found.findings,
        outcome: researchOutcome(traced, found.message),
        ms: Date.now() - startedLooking,
      })}${site ? `, at ${site}` : ''}${found.reused ? ', already held' : ''}`,
    );
    if (known.customer) {
      state.activeCustomer = known.customer;
      out.aboutAccount = known.customer;
    }
    state.pendingClarification = wholeCompany
      ? { question: NARROW_TO_SITE, expecting: 'site', originalText: resuming?.originalText ?? text }
      : null;
    state.clarifyStreak = 0;
    const selling = sellingSoon ? await timed('answer_gen', 'ok', () => sellingSoon) : null;
    if (selling) out.tradeCovered = true;
    if (found.findings.length === 0) {
      stateStore.save(state);
      if (selling) {
        const unconfirmed = `I couldn't confirm the ${subject} from the maker's own page, so check its specification there. How it is used and sold, generally:`;
        return finishTurn(
          t,
          'answered',
          { ...selling, spoken: `${unconfirmed} ${selling.spoken}`, written: `${unconfirmed}\n\n${selling.written}` },
          null,
          [],
          null,
          null,
          null,
        );
      }
      // an account of theirs still has its figures, so finding nothing published offers them and never ends the turn on nothing
      if (known.customer && !withoutFigures && found.message === null) {
        const q = nothingPublishedOffer(known.customer.name);
        state.pendingFollowUp = null;
        state.pendingClarification = {
          question: q,
          expecting: 'source',
          candidates: [known.customer.name],
          originalText: resuming?.originalText ?? text,
        };
        state.clarifyStreak += 1;
        stateStore.save(state);
        annotate(`nothing published was found on ${known.customer.name}, one of their accounts, so their figures were offered`);
        return finishTurn(t, 'clarify', null, q, ['Their figures'], null, null, null);
      }
      return finishTurn(t, 'not_found', withoutFiguresSaid(say(found.message ?? NOTHING_FOUND)), null, [], null, null, null);
    }
    const input = traced;
    const lost = discardReport(input);
    // a search that found sources and served none is a fault worth seeing, and otherwise looks identical to finding nothing
    if (lost) logger.warn(`research served nothing it found: ${lost}`);
    const reportable = reportableResearch(input);
    if (ask === 'comparison' && isBriefKindComparison(question) && !hasPracticalComparisonPoint(reportable)) {
      return fromTheTrade(t, 'the product search did not find a sourced main difference, so the comparison went to the trade');
    }
    let sections: unknown;
    if (!input.focused && (needs === 'background' || needs === 'people') && reportable.length > 1 && answers.llm.organizeResearch) {
      try {
        sections = await timed('answer_gen', 'ok', () =>
          answers.llm.organizeResearch!({ question: text, subject, findings: reportable.map((f) => f.claim) }),
        );
        if (!researchSections(sections, reportable.length)) {
          mark('answer_gen', 'fallback', 'research organizer returned an invalid plan; grouped the original sources instead');
        }
      } catch (e) {
        logger.warn(`could not organize research for ${subject}: ${(e as Error).message}`);
        mark('answer_gen', 'fallback', 'research organizer unavailable; grouped the original sources instead');
      }
    }
    const built0 = researchAnswer({ ...input, sections });
    const built = outsideTheBook
      ? {
          ...built0,
          spoken: `${built0.spoken} ${notOneOfTheirs(subject)}`,
          written: `${built0.written}

${notOneOfTheirs(subject)}`,
        }
      : built0;
    let typed = built;
    if (known.customer && asksForProductTypes(text)) {
      const account = known.customer;
      const list = await timed('tool', 'ok', () => tools.runProductGroups({ customer: account, scope, filter: 'all' }));
      const bought = list.groups
        .filter((g) => g.buying)
        .slice(0, PRODUCT_TYPE_BOUGHT_N)
        .map((g) => g.name);
      const gaps = list.groups
        .filter((g) => !g.buying)
        .slice(0, PRODUCT_TYPE_GAPS_N)
        .map((g) => g.name);
      const picks =
        bought.length + gaps.length > 0
          ? await timed('answer_gen', 'ok', () =>
              answers.productTypes({ customer: account.name, question: text, findings: built.factualClaims, bought, gaps }),
            )
          : [];
      typed = answers.withProductTypes(built, list, picks);
      annotate(`recommended ${picks.length} product types from ${gaps.length} lines they buy nothing in and ${bought.length} they buy`);
      if (typed !== built) out.alsoAsked = out.alsoAsked.filter((a) => a.intent !== 'recommendation');
    }
    const narrowed = wholeCompany
      ? {
          ...typed,
          spoken: `${typed.spoken} ${NARROW_TO_SITE}`,
          written: `${typed.written}

${NARROW_TO_SITE}`,
        }
      : typed;
    const answer = withoutFiguresSaid(selling ? answers.withTrade(narrowed, selling, SELLING_ASIDE_HEADING) : narrowed);
    if (!found.reused) {
      for (const finding of found.findings) {
        findings.record({ finding, subject, custId: null, query: question, correlationId });
      }
    }
    mark('validate', 'ok', `research answer on ${answer.factualClaims.length} claims, sources named in writing only`);
    state.pendingSources = splitSources(answer.written).sources;
    // a company typed in lower case counts once a claim writes it as a name, since the heading keeps the rep's spelling
    const answeredAs =
      !outsideTheBook && turn.keptByReading && !product && !known.customer
        ? nameTheAnswerGave(subject, answer.factualClaims.join(' '))
        : null;
    const named = answeredAs && !namesAMaker(answeredAs) && (await outsideTheirBook(t.deps, answeredAs, scope)) ? answeredAs : null;
    if (named) annotate(`the answer is about ${named}, which is not one of their accounts, so it is who "them" means next`);
    // a company outside the book just answered about is who "them" means next, not the account left in play
    if (outsideTheBook || named) {
      state.outsideCompany = named ?? subject;
      state.activeCustomer = null;
      state.pendingFollowUp = null;
    }
    stateStore.save(state);
    return finishTurn(t, 'answered', answer, null, [], null, null, null);
  }
  return null;
}
