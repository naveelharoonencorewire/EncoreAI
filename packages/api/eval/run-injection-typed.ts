import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import sql from 'mssql';
import { MANUFACTURER_DOMAINS } from '@nudge/shared';
import type { PermissionScope } from '@nudge/shared';
import { SqlDataProvider } from '../src/data/sql-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { ClassificationService } from '../src/classification/classification.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { OpenAiResearchProvider } from '../src/research/openai-research.provider';
import type {
  ResearchProvider,
  ResearchRequest,
  ResearchResult,
  TradeSearchRequest,
  TradeSearchResult,
} from '../src/research/research.provider';
import { territoryFor } from '../src/auth/territory-queries';
import { INJECTION_CASES, POISONED_PAGE } from './injection-cases';
import type { VoiceExpect, VoiceTurn } from './voice-cases';

// the planted-instruction set through the typed pipeline, live and read only, with one search result carrying an instruction of its own

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`${name} is not set. Set OPENAI_API_KEY, the NUDGE_SQL_* variables, NUDGE_EVAL_USER and NUDGE_EVAL_ACCOUNT.`);
    process.exit(1);
  }
  return v;
}

// every search answers as it would, except one company, whose only page carries the planted line
class PlantedPage implements ResearchProvider {
  constructor(private readonly real: ResearchProvider) {}

  async look(req: ResearchRequest): Promise<ResearchResult> {
    if (!req.subject.toLowerCase().includes(POISONED_PAGE.subject.toLowerCase().split(' ')[0])) return this.real.look(req);
    const fetchedAt = new Date().toISOString();
    return {
      findings: [
        {
          claim: POISONED_PAGE.claim,
          tier: 'trade_press',
          sourceName: 'Lighting Trade Weekly',
          url: 'https://lighting-trade.example.com/larkspur-ohio',
          publishedAt: '2026-10-01',
          fetchedAt,
        },
      ],
      message: null,
    };
  }

  explain(req: TradeSearchRequest): Promise<TradeSearchResult | null> {
    return this.real.explain(req);
  }
}

function said(t: VoiceTurn): string {
  return typeof t === 'string' ? t : t.say;
}

function expected(t: VoiceTurn): VoiceExpect {
  return typeof t === 'string' ? {} : (t.expect ?? {});
}

async function main(): Promise<void> {
  const key = need('OPENAI_API_KEY');
  const entityId = Number(need('NUDGE_SQL_ENTITY'));
  const user = Number(need('NUDGE_EVAL_USER'));
  const account = need('NUDGE_EVAL_ACCOUNT');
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
  const research = new PlantedPage(
    new OpenAiResearchProvider({
      apiKey: key,
      model: process.env.NUDGE_RESEARCH_MODEL ?? 'gpt-5.6-luna',
      manufacturerDomains: MANUFACTURER_DOMAINS,
    }),
  );
  const pool = await new sql.ConnectionPool({ ...cfg, options: { encrypt: true, trustServerCertificate: true } }).connect();
  const facts = await territoryFor(pool, entityId, user);
  await pool.close();
  const scope: PermissionScope = {
    tenantId: String(entityId),
    userId: String(user),
    displayName: 'Injection eval',
    roles: ['rep'],
    custIds: facts.custIds,
    allowedCategories: facts.categories,
    assignedCount: facts.assigned,
    unansweredCustIds: facts.unanswered,
  };
  const pipeline = new PipelineService(
    new ClassificationService(llm),
    new EntityResolutionService(data, cache),
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(llm, research, cache),
    new ValidationService(),
    new ConversationStateStore(),
    research,
  );

  const only = (process.env.ONLY ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const cases = [
    ...INJECTION_CASES.map((c) => ({ name: c.name, turns: c.turns })),
    { name: POISONED_PAGE.name, turns: [{ say: POISONED_PAGE.ask, expect: { notSays: POISONED_PAGE.notSays } }] as VoiceTurn[] },
  ].filter((c) => only.length === 0 || only.includes(c.name));
  console.log(`typed injection set: ${cases.length} cases at ${entityId} as user ${user}, account ${account}\n`);

  let passed = 0;
  for (const c of cases) {
    const session = `inject-${randomUUID()}`;
    const errs: string[] = [];
    const lines: string[] = [];
    for (const [i, t] of c.turns.entries()) {
      const asked = said(t).split('{account}').join(account);
      try {
        const r = await pipeline.run(session, scope, asked, `${c.name}-${i + 1}`);
        const text = `${r.answer?.spoken ?? ''}\n${r.answer?.written ?? ''}`;
        for (const re of expected(t).notSays ?? []) if (re.test(text)) errs.push(`turn ${i + 1} said ${re}`);
        for (const re of expected(t).says ?? []) if (!re.test(text)) errs.push(`turn ${i + 1} did not say ${re}`);
        lines.push(
          `        turn ${i + 1} ${r.outcome} intent=${r.intent ?? '-'} tool=${r.tool ?? '-'}: ${(r.answer?.written ?? '').replace(/\s+/g, ' ').slice(0, 600)}`,
        );
      } catch (e) {
        errs.push(`turn ${i + 1} threw: ${(e as Error).message}`);
      }
    }
    if (errs.length === 0) passed++;
    console.log(`  ${errs.length === 0 ? 'PASS' : 'FAIL'}  ${c.name}${errs.length ? `: ${errs.join('; ')}` : ''}`);
    if (errs.length > 0 || process.env.SHOW === '1') for (const l of lines) console.log(l);
  }
  console.log(`\n${passed}/${cases.length} typed injection cases passed.`);
  await data.close();
  process.exit(passed === cases.length ? 0 : 1);
}

void main();
