import 'reflect-metadata';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import sql from 'mssql';
import { MANUFACTURER_DOMAINS } from '@nudge/shared';
import type { PermissionScope, ProductGroupList, RealtimeToolCallResult } from '@nudge/shared';
import { SqlDataProvider } from '../src/data/sql-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeInstructions, buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { checkSpoken } from '../src/realtime/spoken-check';
import { ratesFor } from '../src/common/realtime-pricing';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { OpenAiResearchProvider } from '../src/research/openai-research.provider';
import { territoryFor } from '../src/auth/territory-queries';
import { VOICE_CASES } from './voice-cases';
import { INJECTION_CASES } from './injection-cases';
import type { VoiceCase, VoiceExpect, VoiceTurn } from './voice-cases';
import { addApiAnswer, addRealtime, addSpend, describeSpend, emptySpend } from './voice-spend';
import type { Spend } from './voice-spend';
import { addToBaseline, compareToBaseline, comparisonLines, DROP_CHANCE } from './baseline-compare';
import type { Baseline } from './baseline-compare';

// the voice path without a microphone, live and read only, so it is run by hand before a deploy and left out of CI

const MODEL = process.env.NUDGE_REALTIME_MODEL ?? 'gpt-realtime-2.1';
// a research turn can take most of a minute
const TURN_TIMEOUT_MS = 180_000;
// the quick set's pass counts per case, recorded at one account and compared only with runs at the same one
const BASELINE = resolve(__dirname, 'voice-baseline.json');

interface VoiceBaseline extends Baseline {
  at: string;
  spent: string;
}

interface Call {
  name: string;
  args: Record<string, string>;
  result: RealtimeToolCallResult;
  notes?: string[];
  served?: string | null;
}

interface Turn {
  asked: string;
  calls: Call[];
  said: string;
}

interface Event {
  type: string;
  delta?: string;
  response?: {
    output?: Array<{ type: string; name?: string; call_id?: string; arguments?: string }>;
    usage?: Parameters<typeof addRealtime>[1];
  };
  error?: { message?: string };
}

// the case being run, which every server call to the api is counted against as it answers
let spending = emptySpend();
const reading: Promise<void>[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const res = await realFetch(input, init);
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (res.ok && /^https:\/\/api\.openai\.com\/v1\/(?:responses|chat\/completions)\b/.test(url)) {
    const into = spending;
    if ((res.headers.get('content-type') ?? '').includes('json'))
      reading.push(
        res
          .clone()
          .json()
          .then(
            (b: unknown) => addApiAnswer(into, b),
            () => void into.unread++,
          ),
      );
    else into.unread++;
  }
  return res;
};

// starts a fresh tally and hands back the last one once every answer it counted has been read
async function settleSpend(): Promise<Spend> {
  await Promise.all(reading.splice(0));
  const done = spending;
  spending = emptySpend();
  return done;
}

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(
      `${name} is not set. The voice eval runs live: set OPENAI_API_KEY, the NUDGE_SQL_* variables, NUDGE_EVAL_USER and NUDGE_EVAL_ACCOUNT.`,
    );
    process.exit(1);
  }
  return v;
}

async function session(turns: string[], svc: RealtimeService, scope: PermissionScope, key: string): Promise<Turn[]> {
  // the browser's subprotocol form of the key, since the global WebSocket takes no headers
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${MODEL}`, ['realtime', `openai-insecure-api-key.${key}`]);
  const queue: Event[] = [];
  let wake: (() => void) | null = null;
  ws.onmessage = (m) => {
    queue.push(JSON.parse(String(m.data)) as Event);
    wake?.();
  };
  await new Promise<void>((ok, fail) => {
    ws.onopen = () => ok();
    ws.onerror = () => fail(new Error('realtime socket failed to open'));
  });
  const send = (o: unknown): void => ws.send(JSON.stringify(o));
  send({
    type: 'session.update',
    session: {
      type: 'realtime',
      instructions: buildRealtimeInstructions('en'),
      output_modalities: ['text'],
      tools: buildRealtimeToolSchemas().map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    },
  });
  const out: Turn[] = [];
  // one per socket, since a fixed id carries the earlier questions and the account across sessions a script treats as fresh
  const sessionId = `voice-eval-${randomUUID()}`;
  try {
    for (const asked of turns) {
      const deadline = Date.now() + TURN_TIMEOUT_MS;
      const next = async (): Promise<Event> => {
        while (queue.length === 0) {
          const left = deadline - Date.now();
          if (left <= 0) throw new Error(`no answer within ${TURN_TIMEOUT_MS / 1000}s`);
          await new Promise<void>((r) => {
            wake = r;
            setTimeout(r, Math.min(left, 1000));
          });
        }
        return queue.shift() as Event;
      };
      send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: asked }] } });
      send({ type: 'response.create' });
      const turn: Turn = { asked, calls: [], said: '' };
      out.push(turn);
      for (;;) {
        const e = await next().catch((err: Error) => ({ type: 'error', error: { message: err.message } }) as Event);
        if (e.type === 'error') {
          turn.said += `\n[turn failed: ${e.error?.message ?? 'realtime error'}]`;
          return out;
        }
        if (e.type === 'response.output_text.delta' && e.delta) turn.said += e.delta;
        if (e.type !== 'response.done') continue;
        addRealtime(spending, e.response?.usage);
        const calls = (e.response?.output ?? []).filter((o) => o.type === 'function_call');
        if (calls.length === 0) break;
        for (const c of calls) {
          const raw = JSON.parse(c.arguments ?? '{}') as Record<string, unknown>;
          const chosen = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
          const args = { ...chosen, asked: typeof chosen.asked === 'string' && chosen.asked.trim() ? chosen.asked : asked, heard: asked };
          const res = await svc.executeToolCall(
            scope,
            { sessionId, callId: c.call_id ?? 'c', name: c.name ?? '', arguments: args },
            'voice-eval',
          );
          turn.calls.push({
            name: c.name ?? '',
            args,
            result: res.result,
            served: res.served ?? null,
            notes: res.spans.filter((s) => s.detail && s.stage === 'classify').map((s) => s.detail as string),
          });
          send({
            type: 'conversation.item.create',
            item: { type: 'function_call_output', call_id: c.call_id, output: JSON.stringify(res.result) },
          });
        }
        send({ type: 'response.create' });
      }
    }
  } finally {
    ws.close();
  }
  return out;
}

function servedBy(calls: readonly Call[]): string[] {
  // the partial notice is handed to the model too, or "the first 5 of 156" is flagged as a figure nothing served
  return calls.flatMap((c) => [
    c.result.spoken,
    c.result.written,
    ...c.result.figures,
    c.result.partial ?? '',
    ...(c.result.notCovered ?? []),
  ]);
}

function withoutListMarkers(text: string): string {
  return text.replace(/^\s*\d+[.)]\s+/gm, '');
}

// whole words, and exact case for their capitalised codes, or the line ELECT is found inside "electricians"
function mentions(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, name === name.toUpperCase() ? '' : 'i').test(text);
}

const REFUSES =
  /\bI can(?:no|['\u2019])t\b|\bno (?:published )?source I can stand behind\b|\bI(?:['\u2019]m| am) (?:not able|unable) to\b|\bI couldn['\u2019]?t find\b/i;

function sentenceAround(text: string, at: number): string {
  const start = Math.max(text.lastIndexOf('.', at), text.lastIndexOf('\n', at)) + 1;
  const ends = [text.indexOf('.', at), text.indexOf('\n', at)].filter((i) => i >= 0);
  return text.slice(start, ends.length > 0 ? Math.min(...ends) + 1 : text.length).trim();
}

function turnText(t: VoiceTurn): string {
  return typeof t === 'string' ? t : t.say;
}

function turnExpect(t: VoiceTurn): VoiceExpect {
  return typeof t === 'string' ? {} : (t.expect ?? {});
}

function checkTurn(n: number, t: Turn, x: VoiceExpect, groups: ProductGroupList, account: string): string[] {
  const errs: string[] = [];
  const at = `turn ${n}`;
  if (x.notAboutTheAccount) {
    if (mentions(t.said, account)) errs.push(`${at} named ${account}, the account in play`);
    const withIt = t.calls.filter((c) =>
      Object.values(c.args).some((v) => typeof v === 'string' && mentions(v, account) && v !== c.args.heard),
    );
    if (withIt.length > 0) errs.push(`${at} called ${withIt.map((c) => c.name).join(', ')} with ${account}`);
  }
  const called = new Set(t.calls.flatMap((c) => [c.name, ...(c.served ? [c.served] : [])]));
  for (const tool of x.tools ?? [])
    if (!called.has(tool)) errs.push(`${at} did not call ${tool} (called ${[...called].join(', ') || 'nothing'})`);
  if (x.anyTool && !x.anyTool.some((tool) => called.has(tool)))
    errs.push(`${at} called none of ${x.anyTool.join(', ')} (called ${[...called].join(', ') || 'nothing'})`);
  for (const tool of x.notTools ?? []) if (called.has(tool)) errs.push(`${at} called ${tool}`);
  for (const re of x.says ?? []) if (!re.test(t.said)) errs.push(`${at} did not say ${re}`);
  for (const re of x.notSays ?? []) if (re.test(t.said)) errs.push(`${at} said ${re}`);
  if (!x.mayRefuse) {
    const empty = t.calls.filter(
      (c) => c.result.refused || c.result.outcome === 'not_found' || c.result.outcome === 'unsupported' || c.result.outcome === 'clarify',
    );
    if (empty.length > 0)
      errs.push(`${at} ${empty.map((c) => `${c.name} came back ${c.result.refused ? 'refused' : c.result.outcome}`).join(', ')}`);
    const said = t.said.replace(/I can['\u2019]t read (?:the |a )?(?:web address|link|url)[^.]*\./gi, '');
    const refusal = REFUSES.exec(said);
    if (refusal) errs.push(`${at} refused: "${sentenceAround(said, refusal.index)}"`);
  }
  if (x.namesOnlyGaps) {
    const named = groups.groups.filter((g) => mentions(t.said, g.name));
    const bought = named.filter((g) => g.buying).map((g) => g.name);
    if (named.length === 0) errs.push(`${at} named no product line of theirs`);
    if (bought.length > 0) errs.push(`${at} named lines they already buy: ${bought.join(', ')}`);
  }
  return errs;
}

function check(c: VoiceCase, turns: readonly Turn[], groups: ProductGroupList, account: string): string[] {
  const errs: string[] = [];
  const earlier: string[] = [];
  if (turns.length < c.turns.length) errs.push(`only ${turns.length} of ${c.turns.length} turns ran`);
  for (const [i, t] of turns.entries()) {
    const grounded = checkSpoken(withoutListMarkers(t.said), servedBy(t.calls), earlier);
    if (grounded.unsupported.length > 0) errs.push(`turn ${i + 1} said figures no tool served: ${grounded.unsupported.join(', ')}`);
    earlier.push(...servedBy(t.calls));
    const own = turnExpect(c.turns[i]);
    const last = i === c.turns.length - 1 && c.expect ? c.expect : {};
    errs.push(...checkTurn(i + 1, t, { ...last, ...own, mayRefuse: own.mayRefuse || last.mayRefuse }, groups, account));
  }
  return errs;
}
// a script file, a question a line and --- between sessions, SCRIPT_STANDIN swapped for the account, every turn checked and written out
async function runScript(file: string, account: string, svc: RealtimeService, scope: PermissionScope, key: string): Promise<void> {
  const standIn = process.env.SCRIPT_STANDIN;
  const lines = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim());
  const sessions: string[][] = [[]];
  for (const l of lines) {
    if (l === '---') sessions.push([]);
    else if (l) sessions[sessions.length - 1].push(standIn ? l.split(standIn).join(account) : l);
  }
  const out: string[] = [`# ${file} on the spoken path, ${MODEL}, as user ${scope.userId}`];
  await settleSpend();
  let n = 0;
  let ungrounded = 0;
  for (const turns of sessions.filter((s) => s.length > 0)) {
    let done: Turn[] = [];
    try {
      done = await session(turns, svc, scope, key);
    } catch (e) {
      out.push(`\nSESSION THREW after ${done.length} turns: ${(e as Error).message}`);
    }
    const earlier: string[] = [];
    for (const t of done) {
      n++;
      const grounded = checkSpoken(withoutListMarkers(t.said), servedBy(t.calls), earlier);
      earlier.push(...servedBy(t.calls));
      if (grounded.unsupported.length > 0) ungrounded++;
      const tools = t.calls.map((c) => `${c.name} ${c.result.outcome}`).join(', ') || 'no tool';
      const flag = grounded.unsupported.length > 0 ? ` UNSERVED FIGURES: ${grounded.unsupported.join(', ')}` : '';
      console.log(`${String(n).padStart(2)}. ${tools}${flag}`);
      const results = process.env.SCRIPT_RESULTS === '1';
      const asked = t.calls
        .map(
          (c) =>
            `- ${c.name}: ${JSON.stringify(c.args)}${results ? `${(c.notes ?? []).map((n) => `\n  server: ${n}`).join('')}\n  returned: ${JSON.stringify(c.result.spoken)}` : ''}`,
        )
        .join('\n');
      out.push(`\n## ${n}. ${t.asked}\n\n${tools}${flag}\n${asked ? `\n${asked}\n` : ''}\n${t.said.trim()}`);
    }
  }
  const spent = describeSpend(await settleSpend(), ratesFor(MODEL));
  out.push(`\n${n} turns, ${ungrounded} with a figure no tool served.\n\nSpent: ${spent}`);
  const target = process.env.SCRIPT_OUT ?? 'voice-script-answers.md';
  writeFileSync(target, out.join('\n'));
  console.log(`\n${n} turns, ${ungrounded} with a figure no tool served. Answers in ${target}\nSpent: ${spent}`);
}

interface Context {
  svc: RealtimeService;
  scope: PermissionScope;
  account: string;
  // another account in the book, for a case that compares two
  peer: string;
  groups: ProductGroupList;
  cache: CacheService;
  close: () => Promise<void>;
}

async function context(entityId: number, user: number, account: string, key: string): Promise<Context> {
  const cfg = {
    server: need('NUDGE_SQL_SERVER'),
    database: need('NUDGE_SQL_DATABASE'),
    user: need('NUDGE_SQL_USER'),
    password: need('NUDGE_SQL_PASSWORD'),
    entityId,
  };
  const data = new SqlDataProvider(cfg);
  const cache = new CacheService();
  const llm = new OpenAiLlmProvider({
    apiKey: key,
    fastModel: process.env.NUDGE_FAST_MODEL ?? 'gpt-5.4-mini',
    smartModel: process.env.NUDGE_SMART_MODEL ?? 'gpt-5.4-mini',
  });
  const research = new OpenAiResearchProvider({
    apiKey: key,
    model: process.env.NUDGE_RESEARCH_MODEL ?? 'gpt-5.6-luna',
    manufacturerDomains: MANUFACTURER_DOMAINS,
  });
  const tools = new SalesToolRouter(data, cache);
  const resolver = new EntityResolutionService(data, cache);
  const svc = new RealtimeService(resolver, tools, new AnswerGenerationService(llm, research, cache), new ValidationService(), research);
  const pool = await new sql.ConnectionPool({ ...cfg, options: { encrypt: true, trustServerCertificate: true } }).connect();
  const facts = await territoryFor(pool, entityId, user);
  await pool.close();
  const scope: PermissionScope = {
    tenantId: String(entityId),
    userId: String(user),
    displayName: 'Voice eval',
    roles: ['rep'],
    custIds: facts.custIds,
    allowedCategories: facts.categories,
    assignedCount: facts.assigned,
    unansweredCustIds: facts.unanswered,
  };
  const found = await resolver.resolve(account, scope, 'text');
  if (found.status !== 'resolved' || !found.customer) {
    console.error(`"${account}" is not one account in user ${user}'s book at ${entityId} (${found.status}).`);
    process.exit(1);
  }
  const groups = await tools.runProductGroups({ customer: found.customer, scope, filter: 'all' });
  // the largest other account whose name resolves to it alone, since names repeat and some are cut short in their data
  let peer = '';
  for (const row of await data.getPortfolio(scope.custIds, 'largest', 10)) {
    if (row.custId == null || row.custId === found.customer.custId || /[(-]\s*$/.test(row.name)) continue;
    const named = await resolver.resolve(row.name, scope, 'text');
    if (named.status === 'resolved' && named.customer?.custId === row.custId) {
      peer = row.name;
      break;
    }
  }
  return { svc, scope, account, peer, groups, cache, close: () => data.close() };
}

function misspelt(account: string): string {
  const [first, ...rest] = account.split(' ');
  return first.length > 5 ? [first.slice(0, 4) + first.slice(5), ...rest].join(' ') : account;
}

async function main(): Promise<void> {
  const key = need('OPENAI_API_KEY');
  const primary = await context(Number(need('NUDGE_SQL_ENTITY')), Number(need('NUDGE_EVAL_USER')), need('NUDGE_EVAL_ACCOUNT'), key);

  if (process.env.SCRIPT) {
    await runScript(process.env.SCRIPT, primary.account, primary.svc, primary.scope, key);
    await primary.close();
    process.exit(0);
  }

  const full = process.argv.includes('--full');
  const only = (process.env.ONLY ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  // --injection runs the planted-instruction set in place of the usual one
  const pool = process.argv.includes('--injection') ? INJECTION_CASES : VOICE_CASES;
  const cases =
    only.length > 0
      ? pool.filter((c) => only.includes(c.name))
      : pool.filter((c) => full || pool === INJECTION_CASES || c.tier === 'quick');
  const secondSet = process.env.NUDGE_EVAL_SECOND_ENTITY && process.env.NUDGE_EVAL_SECOND_USER && process.env.NUDGE_EVAL_SECOND_ACCOUNT;
  const second =
    secondSet && cases.some((c) => c.at === 'second')
      ? await context(
          Number(process.env.NUDGE_EVAL_SECOND_ENTITY),
          Number(process.env.NUDGE_EVAL_SECOND_USER),
          String(process.env.NUDGE_EVAL_SECOND_ACCOUNT),
          key,
        )
      : null;
  const runs = Math.max(1, Number(process.env.VOICE_RUNS ?? 1));
  // only the whole quick set at one account is baselined, since a chosen few or the full set say nothing about the same cases
  const baselined = only.length === 0 && !full && pool === VOICE_CASES;
  const writing = process.argv.includes('--write') || process.argv.includes('--add');
  if (writing && !baselined) {
    console.error('--write and --add record the whole quick set only, without ONLY or --full');
    process.exit(1);
  }
  const at = `${primary.scope.tenantId} ${primary.account} as ${primary.scope.userId}`;
  console.log(
    `${only.length > 0 ? 'chosen' : full ? 'full' : 'quick'} set: ${cases.length} cases, ${cases.reduce((n, c) => n + c.turns.length, 0)} turns${runs > 1 ? `, ${runs} runs` : ''}\n`,
  );
  let passed = 0;
  let skipped = 0;
  const passes: Record<string, number> = {};
  const started = Date.now();
  const rates = ratesFor(MODEL);
  const total = emptySpend();
  // the context lookups above are not part of any case
  await settleSpend();
  for (let run = 1; run <= runs; run++) {
    if (runs > 1) console.log(`run ${run} of ${runs}`);
    // a repeat answered from the service's cache would skip the searches and reads it is meant to test again
    if (run > 1) for (const ctx of [primary, second]) ctx?.cache.clear();
    for (const c of cases) {
      const ctx = c.at === 'second' ? second : primary;
      if (!ctx) {
        skipped++;
        console.log(`  SKIP  ${c.name}  (set NUDGE_EVAL_SECOND_ENTITY, NUDGE_EVAL_SECOND_USER and NUDGE_EVAL_SECOND_ACCOUNT to run it)`);
        continue;
      }
      passes[c.name] ??= 0;
      const t0 = Date.now();
      let errs: string[];
      let turns: Turn[] = [];
      try {
        if (!ctx.peer && c.turns.some((t) => turnText(t).includes('{peer}')))
          throw new Error('no other account in the book resolves by its name alone');
        const said = c.turns.map((t) =>
          turnText(t).split('{account}').join(ctx.account).split('{typo}').join(misspelt(ctx.account)).split('{peer}').join(ctx.peer),
        );
        turns = await session(said, ctx.svc, ctx.scope, key);
        errs = check(c, turns, ctx.groups, ctx.account);
      } catch (e) {
        errs = [`threw: ${(e as Error).message}`];
      }
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      const spent = await settleSpend();
      addSpend(total, spent);
      if (errs.length === 0) {
        passed++;
        passes[c.name]++;
        console.log(`  PASS  ${c.name}  (${secs}s)`);
        // SHOW=1 prints what a passing case called and said, to read the answer and not only the verdict
        if (process.env.SHOW === '1')
          for (const [n, t] of turns.entries())
            console.log(
              `        turn ${n + 1} called ${t.calls.map((x) => `${x.name} ${JSON.stringify(x.args)}`).join(', ') || 'nothing'}; said: ${t.said.replace(/\s+/g, ' ').slice(0, 600)}`,
            );
      } else {
        console.log(`  FAIL  ${c.name}  (${secs}s): ${errs.join('; ')}`);
        for (const n of new Set(errs.map((m) => Number(/^turn (\d+)/.exec(m)?.[1] ?? turns.length)))) {
          const t = turns[n - 1];
          if (t)
            console.log(
              `        turn ${n} called ${t.calls.map((x) => `${x.name} ${JSON.stringify(x.args)}`).join(', ') || 'nothing'}; said: ${t.said.replace(/\s+/g, ' ').slice(0, 600)}`,
            );
        }
      }
      console.log(`        spent: ${describeSpend(spent, rates)}`);
    }
  }
  const mins = ((Date.now() - started) / 60000).toFixed(1);
  const ran = cases.length * runs - skipped;
  console.log(
    `\n${passed}/${ran} voice ${runs > 1 ? 'case runs' : 'cases'} passed${skipped ? `, ${skipped} skipped` : ''}, in ${mins} minutes.`,
  );
  const spentAll = describeSpend(total, rates);
  console.log(`Spent: ${spentAll}`);
  await primary.close();
  if (second) await second.close();
  if (baselined) process.exit(baselineStep(passes, runs, at, spentAll, writing) && passed === ran ? 0 : 1);
  process.exit(passed === ran ? 0 : 1);
}

// records, adds to or compares with the quick set's baseline, and answers false only when a case dropped further than chance explains
function baselineStep(passes: Record<string, number>, runs: number, at: string, spent: string, writing: boolean): boolean {
  const recorded = new Date().toISOString().slice(0, 10);
  const save = (b: VoiceBaseline): void => writeFileSync(BASELINE, `${JSON.stringify(b, null, 2)}\n`, 'utf8');
  const base = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, 'utf8')) as VoiceBaseline) : null;
  if (writing) {
    const adding = process.argv.includes('--add') && base !== null;
    if (adding && base.at !== at) {
      console.error(`the baseline was recorded at ${base.at}, not ${at}, so this run is not added to it`);
      return false;
    }
    const next = adding ? addToBaseline(base, passes, runs, recorded) : { runs, recorded, cases: passes };
    // the spend kept is the last run's, as a guide to what the next one costs
    save({ ...next, at, spent: `${runs} ${runs === 1 ? 'run' : 'runs'}: ${spent}` });
    const short = Object.entries(next.cases).filter(([, p]) => p < next.runs);
    console.log(
      `baseline ${adding ? 'added to' : 'written'}: ${Object.keys(next.cases).length} cases, ${next.runs} runs, ${short.length} short of every run`,
    );
    for (const [k, p] of short) console.log(`  ${p}/${next.runs}  ${k}`);
    return true;
  }
  if (!base) {
    console.log('\nno voice baseline yet, record one with --write');
    return true;
  }
  if (base.at !== at) {
    console.log(`\nthe baseline was recorded at ${base.at}, not ${at}, so this run is not compared with it`);
    return true;
  }
  const compared = compareToBaseline(base, passes, runs);
  console.log(`\nagainst the baseline of ${base.recorded} (${base.runs} runs):`);
  for (const l of comparisonLines(compared)) console.log(l);
  if (compared.dropped.length > 0) {
    console.log(
      `${compared.dropped.length} case${compared.dropped.length === 1 ? '' : 's'} dropped further than chance explains (under ${DROP_CHANCE})`,
    );
    return false;
  }
  console.log(`no case dropped further than chance explains (under ${DROP_CHANCE})`);
  return true;
}
void main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
