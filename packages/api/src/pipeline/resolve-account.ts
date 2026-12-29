import {
  acceptsFollowUp,
  accountNumberGiven,
  accountNumberSaid,
  ACCOUNT_OPTIONS,
  shownCustomerType,
  asksForAPriority,
  BOOK_PICK_OPTION,
  BOOK_PICK_QUESTION,
  CLARIFY_LIMIT,
  CLARIFY_MAX,
  CLARIFY_MAX_SPOKEN,
  clarifyQuestion,
  correctedName,
  companyNamedIn,
  followsOn,
  listOption,
  mentionsName,
  nameIsNobody,
  namesInTheWords,
  nameWindowsIn,
  saysNo,
  namesTheDistributor,
  NEEDS_AN_ACCOUNT,
  NO_ACCOUNT_TO_ASK_ABOUT,
  onlyAName,
  optionName,
  ownCompanyAnswer,
  pointsAtAnAccount,
  SEARCH_THE_WEB,
  spokenAccountNameKey,
  subjectWasSaid,
} from '@nudge/shared';
import type { CustomerRef } from '@nudge/shared';
import type { ResolutionResult } from '../resolution/entity-resolution.service';
import { accountInReply, bareNameInBook } from './in-their-book';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import { repWords } from './pipeline-result';
import type { PipelineResult } from './pipeline-result';
import { say } from './answer-shapes';
import { ASKS_OFF_AGREEMENT, ASKS_OVERRIDES, nameOffered } from './words';
import { fromTheTrade, isWork } from './trade-turn';
import { nearByTheModel } from './web-ask';
import { IDENTITY_MISMATCH, IDENTITY_NAMED } from '../common/trace-payload';

const ACCOUNT_LABELS = ACCOUNT_OPTIONS.map((o) => o.label);
const LIST_PICK_QUESTION = 'Which account on that list do you mean?';
// a question about several accounts on the list is not answered by picking one of them
const ABOUT_SEVERAL = /\b(?:those|these|both)\b/i;
const squashed = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export async function resolveTheAccount(t: RoutedTurn): Promise<PipelineResult | CustomerRef> {
  const {
    deps,
    scope,
    text,
    voice,
    state,
    timed,
    mark,
    annotate,
    out,
    turn,
    intent,
    resuming,
    original,
    accepted,
    confirmedName,
    picked,
    outsideTheBook,
  } = t;
  const { resolver, tools, answers, stateStore } = t.deps;
  const groupAsked = turn.classification.entities.productName ?? null;
  // the name the model read out of the words, and with none the whole of the words were matched as the name
  const modelName = turn.classification.entities.customerName ?? null;

  // a bare view choice names the current account, not an account supplied only by the model
  if (
    !resuming &&
    state.activeCustomer &&
    scope.custIds.includes(state.activeCustomer.custId) &&
    /^\s*(?:let['’]s\s+)?(?:start|begin)\s+(?:(?:the\s+)?one\s+)?with\s+(?:gross\s+)?margin(?:\s*,?\s*please)?[.!?]*\s*$/i.test(
      repWords(text, voice),
    )
  ) {
    turn.customerName = state.activeCustomer.name;
  }

  // an account picked from the list is the one asked about, though the classifier read no name in the words
  const pickedOne = resolver.selectedAccounts(scope);
  if (pickedOne.length === 1 && !turn.customerName && NEEDS_AN_ACCOUNT.has(intent)) turn.customerName = pickedOne[0].name;

  // the recognized number outranks a different number or name supplied by the model
  const numberSaid =
    NEEDS_AN_ACCOUNT.has(intent) && !picked && !confirmedName && !accepted ? accountNumberSaid(repWords(text, voice)) : null;
  if (numberSaid) turn.customerName = numberSaid;
  const byNumber = numberSaid ? await timed('resolve', 'ok', () => resolver.resolve(numberSaid, scope)) : null;
  // a name several of their accounts share is one of theirs, so the accounts are offered and nothing is looked up on the web
  let shared: ResolutionResult | null = null;
  if (numberSaid && byNumber?.status === 'resolved' && byNumber.customer) {
    // the number goes with the name, so another account of the same name is never the one answered
    turn.customerName = `${byNumber.customer.name} (account ${numberSaid})`;
    annotate(`${numberSaid} in the question is the number of ${byNumber.customer.name}`);
  } else if (intent === 'clarification_required' || (NEEDS_AN_ACCOUNT.has(intent) && !turn.customerName)) {
    const itemRead = [groupAsked, turn.itemCode, turn.itemQuery].filter((w): w is string => !!w).map(squashed);
    const code = turn.itemCode ? squashed(turn.itemCode) : null;
    const notTheItem = (n: string): string =>
      itemRead.includes(squashed(n))
        ? ''
        : n
            .split(' ')
            .filter((w) => squashed(w) !== code)
            .join(' ');
    // the product or item read and a company already found outside the book are no names for the resolver, which gives a group or the bare trade answer
    const candidates = intent === 'clarification_required' || outsideTheBook ? [] : namesInTheWords(text).map(notTheItem).filter(Boolean);
    // the resolver matches a name and not a sentence carrying one
    const hits =
      candidates.length === 0
        ? []
        : await timed('resolve', 'ok', async () => {
            const tried: ResolutionResult[] = [];
            for (const candidate of candidates) {
              const hit = await resolver.resolve(candidate, scope);
              tried.push(hit);
              if (hit.customer) break;
            }
            return tried;
          });
    const found = hits.find((h) => h.customer)?.customer ?? null;
    shared = hits.find((h) => h.status === 'ambiguous') ?? null;
    // the capitalised runs split a name at a slash or a number, so the whole words are read for one of their accounts before deciding none is named
    const whole =
      found || intent === 'clarification_required' || outsideTheBook ? null : await resolver.accountNamedIn(text, scope).catch(() => null);
    const named = found ?? whole;
    if (named) {
      turn.customerName = named.name;
      annotate(`the model named no account and "${named.name}" in the question is one of theirs`);
    } else if (hits.length > 0 && !shared && resuming?.expecting !== 'customer') {
      annotate('the question names something that is not one of their accounts, so it was answered as general trade knowledge');
      const trade = await timed('answer_gen', 'ok', () => answers.industry(text));
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(t, 'answered', trade, null, [], null, null, null);
    }
  }

  if (intent === 'clarification_required' || (NEEDS_AN_ACCOUNT.has(intent) && !turn.customerName)) {
    const theirTerms = intent === 'price_method' && (ASKS_OFF_AGREEMENT.test(text) || ASKS_OVERRIDES.test(text));
    // the model writes the account in play into the slot for "them", which is not the rep naming it
    const said = repWords(text, voice);
    const typed = turn.customerName && mentionsName(said, turn.customerName) ? turn.customerName : null;
    // a misspelled account on its own reads as a work question needing no account, and the trade search then answers about strangers
    const inBook = intent === 'clarification_required' && !original && said ? await bareNameInBook(deps, typed, said, scope) : null;
    // a bare name matching too many accounts is narrowed first, or the question of what to look at is asked of a name that is no account
    const narrowed = inBook?.many ? await nearByTheModel(t, typed ?? said) : [];
    const bareName = inBook?.many ? (narrowed.length > 0 ? { named: null, near: narrowed } : null) : inBook;
    if (outsideTheBook) {
      // the rep has moved on, and the account left in play would be written into the trade question as its subject
      state.activeCustomer = null;
      return fromTheTrade(t, `"${outsideTheBook}" is outside their book, so answered from what is published`, outsideTheBook);
    }
    // an item of theirs the classifier read in a question of what was sold is their business, whatever the work reading says
    const itemOfTheirs = intent === 'order_history' && !!(turn.itemCode || turn.itemQuery);
    if (!original && !theirTerms && !bareName && !shared && !itemOfTheirs && (await isWork(t)))
      return fromTheTrade(t, 'about to ask which account, and read as a work question needing none, so answered as general knowledge');
    const inReply =
      resuming?.expecting === 'customer'
        ? await accountInReply(deps, text, scope, voice ? 'voice' : 'text')
        : (bareName ?? { named: null, near: [] });
    const yesTo = confirmedName ? await resolver.resolve(confirmedName, scope).catch(() => null) : null;
    const settled = yesTo?.status === 'resolved' && yesTo.customer ? yesTo.customer : inReply.named;
    const askedWords = resuming?.expecting === 'customer' ? resuming.originalText : null;
    if (settled && askedWords && modelName && !onlyAName(askedWords, [settled.name, modelName])) {
      // a pick settles the account the held words asked about, and words beyond its name that the model could not read are briefed as the account whole
      out.resolvedCustomerName = settled.name;
      out.aboutAccount = settled;
      mark('permission', 'ok', `cust_id ${settled.custId} is in scope`);
      state.activeCustomer = settled;
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      t.intent = 'customer_briefing';
      annotate(`the words ask more than the name ${settled.name} and the model read no question, so the account was briefed`);
      return settled;
    }
    if (settled) {
      const q = `What would you like to know about ${settled.name}?`;
      state.activeCustomer = settled;
      state.pendingClarification = voice ? null : { question: q, expecting: 'intent', candidates: ACCOUNT_LABELS };
      state.clarifyStreak = 0;
      stateStore.save(state);
      annotate(`the reply settled ${settled.name} and nothing else was asked, so what they want about it was asked`);
      return finishTurn(t, 'clarify', null, q, voice ? [] : ACCOUNT_LABELS, null, null, null);
    }
    const fewShare = shared && (shared.totalMatches ?? shared.candidates?.length ?? 0) <= CLARIFY_MAX ? (shared.candidates ?? []) : [];
    const near = inReply.near.length > 0 ? inReply.near : fewShare;
    if (near.length > 0) {
      const opts = near.map((c) => `${c.name} (${c.label})`);
      const q = clarifyQuestion(opts, opts.length);
      state.pendingClarification = { question: q, expecting: 'customer', candidates: opts, originalText: resuming?.originalText ?? text };
      stateStore.save(state);
      annotate(`"${text}" is close to ${near.map((c) => c.name).join(', ')}, so it was offered back rather than asked about`);
      return finishTurn(t, 'clarify', null, q, opts, null, null, null);
    }
    if (state.clarifyStreak >= CLARIFY_LIMIT) {
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      annotate(`asked which account ${CLARIFY_LIMIT} times running, so the question was answered rather than asked again`);
      return finishTurn(t, 'unsupported', say(NO_ACCOUNT_TO_ASK_ABOUT), null, [], null, null, null);
    }
    const asked = resuming?.originalText ?? text;
    const offered = nameOffered(turn.classification.clarificationQuestion);
    const meant = offered ? (await accountInReply(deps, offered, scope, 'text').catch(() => null))?.named : null;
    if (meant) {
      // held as a candidate as the resolver's own offer is, so a yes confirms it
      const opts = [`${meant.name} (${shownCustomerType(meant.customerType) ?? 'account'})`];
      const q = clarifyQuestion(opts, 1);
      state.pendingClarification = { question: q, expecting: 'customer', candidates: opts, originalText: asked };
      state.clarifyStreak += 1;
      stateStore.save(state);
      annotate(`the model asked whether ${meant.name} was meant, so it was offered as a candidate the reply can confirm`);
      return finishTurn(t, 'clarify', null, q, opts, null, null, null);
    }
    // a new question while accounts are on offer, or straight after a list, offers those accounts, since asking with nothing to tap is a dead end
    const stillOffered = resuming?.expecting === 'customer' && (resuming.candidates?.length ?? 0) > 1 ? (resuming.candidates ?? []) : [];
    const listed =
      stillOffered.length > 0 || ABOUT_SEVERAL.test(asked)
        ? []
        : (state.heldList?.shown.entries ?? []).slice(0, voice ? CLARIFY_MAX_SPOKEN : CLARIFY_MAX).map(listOption);
    const onScreen = stillOffered.length > 0 ? stillOffered : listed;
    if (onScreen.length > 1 && !asksForAPriority(asked)) {
      const q = stillOffered.length > 0 ? (resuming?.question ?? clarifyQuestion(onScreen, onScreen.length)) : LIST_PICK_QUESTION;
      // a bare yes to several asks nothing new, so the question held stays the one a pick answers
      const about = intent === 'clarification_required' || acceptsFollowUp(repWords(text, voice) || text) ? asked : text;
      // accounts offered in place of a name outside the book keep the web beside them, or the question asked again offers it in words and not as a choice
      const web =
        stillOffered.length > 0 && resuming?.orWeb
          ? { orWeb: resuming.orWeb, reading: resuming.reading, profiled: resuming.profiled }
          : null;
      state.pendingClarification = { question: q, expecting: 'customer', candidates: onScreen, originalText: about, ...web };
      state.clarifyStreak += 1;
      stateStore.save(state);
      annotate(
        `asked which account with the ${onScreen.length} ${stillOffered.length > 0 ? 'still on offer' : 'on the list just shown'} as the options`,
      );
      return finishTurn(t, 'clarify', null, q, web ? [...onScreen, SEARCH_THE_WEB] : onScreen, null, null, null);
    }
    const bookPick = asksForAPriority(asked);
    const q = bookPick ? BOOK_PICK_QUESTION : (turn.classification.clarificationQuestion ?? 'Which customer would you like?');
    state.pendingClarification = { question: q, expecting: 'customer', originalText: asked };
    state.clarifyStreak += 1;
    stateStore.save(state);
    return finishTurn(t, 'clarify', null, q, bookPick ? [BOOK_PICK_OPTION] : [], null, null, null);
  }

  const own = turn.customerName ? await tools.distributorName() : null;
  if (own && namesTheDistributor(turn.customerName, own)) {
    const [coverage, asOfNow] = await Promise.all([tools.coverageDate(), tools.asOf()]);
    const through = Number(String(coverage ?? '').slice(0, 4));
    const later = [...text.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => Number(m[1])).find((y) => through > 0 && y > through);
    annotate(
      `"${turn.customerName}" is the distributor itself, so it was answered as their own company rather than looked up as a customer`,
    );
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      'unsupported',
      say(ownCompanyAnswer(own, later ? { year: later, asOf: asOfNow } : null)),
      null,
      [],
      asOfNow,
      null,
      null,
    );
  }

  // the model hands back the customer already in play when a rep names a new one, so the words they actually typed are tried first
  const lookupWords = correctedName(text) ?? text;
  let requestedName: string | null = null;
  if (
    voice &&
    repWords(text, voice) &&
    state.activeCustomer &&
    turn.customerName === state.activeCustomer.name &&
    !lookupWords.toLowerCase().includes(state.activeCustomer.name.toLowerCase()) &&
    !picked &&
    !confirmedName &&
    !accepted &&
    !pointsAtAnAccount(lookupWords)
  ) {
    const windows = nameWindowsIn(lookupWords);
    for (const name of windows) {
      const match = await resolver.knownAccount(name, scope);
      if (match.status !== 'none') {
        requestedName = name;
        break;
      }
    }
    // an explicit unknown name must not fall back to the account supplied by the model
    requestedName ??= windows.find((name) => mentionsName(name, state.activeCustomer!.name)) ?? null;
  }
  const heardName =
    voice?.heard && !accepted && !pointsAtAnAccount(lookupWords) && turn.customerName && !mentionsName(lookupWords, turn.customerName)
      ? companyNamedIn(lookupWords)
      : null;
  const typed = picked ?? confirmedName ?? requestedName ?? heardName ?? optionName(lookupWords);
  // a yes to an offered part names no account, and read as one it can match an account with the word in its name
  const stale = turn.customerName !== null && !accepted && !mentionsName(text, turn.customerName);
  const askedFor = resuming?.expecting === 'customer' || stale || picked !== null || confirmedName !== null || requestedName !== null;
  // a bare yes or no is a reply to what was said, so YES ELECTRIC is never the account a "yes" names
  const aReply = picked === null && !confirmedName && (acceptsFollowUp(text) || saysNo(text));
  const channel = voice && !correctedName(voice.heard ?? text) ? ('voice' as const) : ('text' as const);
  // a short reply such as "show me" sounds like part of some account's name, so only an account asked for or a company named is matched by sound
  const byWords =
    resuming?.expecting === 'customer' || picked !== null || (heardName !== null && typed === heardName) ? channel : ('text' as const);
  const exactPick = confirmedName && spokenAccountNameKey(confirmedName);
  const selected = resolver.selectedAccounts(scope);
  let res: ResolutionResult | null =
    selected.length === 1
      ? { status: 'resolved' as const, customer: selected[0] }
      : askedFor && typed.length > 0 && !aReply
        ? await timed('resolve', 'ok', () => resolver.resolve(typed, scope, requestedName || exactPick ? 'text' : byWords))
        : null;
  if (res && res.status !== 'none') annotate(`read "${typed}" from what was typed rather than "${turn.customerName ?? ''}"`);
  if (!res || (res.status === 'none' && !requestedName && !heardName))
    res = await timed('resolve', 'ok', () => resolver.resolve(turn.customerName, scope, channel));
  // the model can write a different name from the one the rep said, so a whole account name in the words is tried before asking or giving up
  if (!res.ambiguousSpokenNumber && (res.status === 'none' || res.status === 'ambiguous')) {
    const inWords = await resolver.accountNamedIn(lookupWords, scope).catch(() => null);
    if (inWords) {
      annotate(`"${turn.customerName ?? ''}" matched no single account, and the words name ${inWords.name} whole`);
      res = { status: 'resolved', customer: inWords };
    }
  }
  // on voice the words are the transcript of the audio the model misheard, so one account spelt near in them beats a name nobody said
  if (voice && !res.ambiguousSpokenNumber && !requestedName && !confirmedName && (res.status === 'none' || res.status === 'ambiguous')) {
    const heard = await resolver.accountHeardIn(lookupWords, scope).catch(() => null);
    if (heard) {
      annotate(`"${turn.customerName ?? ''}" matched no single account, and the words heard name ${heard.name} a letter or two out`);
      res = { status: 'resolved', customer: heard };
    }
  }
  // a pronoun, an offer taken, or the shared name typed again with no account asked for all mean the account in play, so its id is kept
  if (
    res.status === 'ambiguous' &&
    !res.ambiguousSpokenNumber &&
    state.activeCustomer &&
    (pointsAtAnAccount(text) || accepted !== null || resuming?.expecting !== 'customer') &&
    squashed(turn.customerName ?? '') === squashed(state.activeCustomer.name) &&
    scope.custIds.includes(state.activeCustomer.custId)
  ) {
    res = { status: 'resolved', customer: state.activeCustomer };
  }
  const notTheirs = turn.customerName ?? '';
  // a number is never a company, so one that is no account of theirs is reported missing and never looked up on the web
  const numberNotTheirs = accountNumberGiven(notTheirs);
  // a company outside the book is planned for from its published pages and said to be outside it, without being reported missing
  if (
    res.status === 'none' &&
    notTheirs &&
    !numberNotTheirs &&
    !nameIsNobody(notTheirs) &&
    (!voice || subjectWasSaid(notTheirs, voice.asked || text))
  ) {
    state.activeCustomer = null;
    return fromTheTrade(t, `"${notTheirs}" is not one of their accounts, so answered from what is published`, notTheirs);
  }
  if (res.status === 'none') {
    const why = numberNotTheirs
      ? `I couldn't find an account numbered ${numberNotTheirs} in your access.`
      : nameIsNobody(turn.customerName ?? '')
        ? "There's no account behind that, so I have no figures for it. Ask me about it generally and I'll tell you what I know."
        : "I couldn't find that account in your access.";
    state.pendingClarification = { question: why, expecting: 'customer', originalText: resuming?.originalText ?? original ?? text };
    stateStore.save(state);
    return finishTurn(t, 'not_found', say(why), null, [], null, null, null);
  }
  if (res.status === 'no_figures') {
    const named = res.customer!.name;
    stateStore.save(state);
    return finishTurn(
      t,
      'not_found',
      say(`${named} is one of your accounts, but I don't hold any figures for it, so there's nothing I can tell you about it yet.`),
      null,
      [],
      null,
      null,
      null,
    );
  }
  if (res.status === 'ambiguous') {
    const found = res.candidates ?? [];
    const total = res.totalMatches ?? found.length;
    // past the cap the names are dropped, since a few of hundreds would read as the choices when they are not, unless the small model narrows them
    const many = total > CLARIFY_MAX;
    const near = many ? await nearByTheModel(t, turn.customerName || typed) : [];
    const opts = many && near.length === 0 ? [] : (near.length > 0 ? near : found).map((c) => `${c.name} (${c.label})`);
    const q = clarifyQuestion(opts, near.length > 0 ? opts.length : total);
    state.pendingClarification = {
      question: q,
      expecting: 'customer',
      candidates: opts,
      originalText: resuming?.originalText ?? original ?? text,
    };
    state.spokenChoiceOffset = 0;
    state.clarifyStreak += 1;
    stateStore.save(state);
    return finishTurn(t, 'clarify', null, q, opts, null, null, null);
  }

  // a name the model corrected itself is a misspelling all the same, and a misspelling is offered back before anything is answered
  const slipped =
    !voice && !accepted && !picked && !confirmedName ? await resolver.spelledOnlyNear(text, res.customer!, scope).catch(() => null) : null;
  if (slipped) {
    const opts = [`${slipped.name} (${slipped.label})`];
    const q = clarifyQuestion(opts, 1);
    state.pendingClarification = { question: q, expecting: 'customer', candidates: opts, originalText: resuming?.originalText ?? text };
    state.clarifyStreak += 1;
    stateStore.save(state);
    annotate(`the model read "${turn.customerName ?? ''}" as ${slipped.name}, and the words only spell it near, so it was offered back`);
    return finishTurn(t, 'clarify', null, q, opts, null, null, null);
  }

  // one account named whole in the words that is not the one resolved means the read went astray, so it is confirmed before any figure is read
  const reply = accepted || picked !== null || confirmedName !== null || resuming?.expecting === 'customer';
  const namedWhole = reply ? [] : await resolver.accountsNamedIn(lookupWords, scope).catch(() => [] as CustomerRef[]);
  const named = namedWhole.length === 1 ? namedWhole[0] : null;
  if (named && named.custId !== res.customer!.custId) {
    const opts = [`${named.name} (${shownCustomerType(named.customerType) ?? 'account'})`];
    const q = clarifyQuestion(opts, 1);
    state.pendingClarification = { question: q, expecting: 'customer', candidates: opts, originalText: text };
    state.clarifyStreak += 1;
    stateStore.save(state);
    mark(
      'validate',
      'error',
      `${IDENTITY_MISMATCH}: the words name ${named.name} whole and ${res.customer!.name} was resolved, so no figure was read`,
    );
    return finishTurn(t, 'clarify', null, q, opts, null, null, null);
  }

  const customer = res.customer!;
  // a number in the account's own name belongs to the account, so the item held or none is read in its place
  const ownNumbers = customer.name
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => /\d/.test(w))
    .map(squashed);
  if (turn.itemCode && ownNumbers.includes(squashed(turn.itemCode))) turn.itemCode = null;
  if (turn.itemQuery && ownNumbers.includes(squashed(turn.itemQuery))) turn.itemQuery = null;
  out.resolvedCustomerName = customer.name;
  out.aboutAccount = customer;
  mark('permission', 'ok', `cust_id ${customer.custId} is in scope${named ? `, ${IDENTITY_NAMED}` : ''}`);
  // settled before any read, so a read that times out loses the answer and not the account the next turn leans on
  state.activeCustomer = customer;
  // "same for X" after a briefing names nothing new to ask about, and the router read what it repeats from the turn before
  const repeatsTheTurnBefore = followsOn(original ?? text) && (state.turnNotes?.length ?? 0) > 0;
  const bare = onlyAName(original ?? text, modelName ? [customer.name, modelName, turn.customerName] : []);
  if (!voice && !accepted && intent === 'customer_briefing' && bare && !repeatsTheTurnBefore) {
    const q = `What would you like to know about ${customer.name}?`;
    state.pendingClarification = { question: q, expecting: 'intent', candidates: ACCOUNT_LABELS };
    state.clarifyStreak = 0;
    stateStore.save(state);
    annotate(`${customer.name} was named and nothing asked about it, so what they want was offered rather than a briefing guessed`);
    return finishTurn(t, 'clarify', null, q, ACCOUNT_LABELS, null, null, null);
  }
  return customer;
}
