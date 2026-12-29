import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type sql from 'mssql';
import type { Classification } from '@nudge/shared';
import { asksSmallestAccounts, countFromText, PORTFOLIO_VIEWS, SPOKEN_PORTFOLIO_VIEWS } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { getPortfolio } from '../src/data/sql/book-reads';
import { ID_BATCH } from '../src/data/sql/sql-values';
import { guardRefusal } from '../src/classification/refusal-guard';
import { pipeline, router } from './support/pipeline';

// "my three lowest accounts" asks for the bottom of the book by sales, and was answered with the top of it and five rows

const scope = scopeFromToken('dana');
const ASCENDING = ['Williams Collective', 'Singleton Company', 'Hollis Partners'];

// the live classifier reads the question as the largest view, which the words have to overrule
class ReadAsLargest extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: 'largest',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { customerName: null, productName: null, period: null, region: null },
    } as Classification;
  }
}

async function ask(text: string, llm: FakeLlmProvider = new FakeLlmProvider()) {
  const store = new ConversationStateStore();
  const p = pipeline({ llm, state: store });
  const session = `s${Math.random()}`;
  store.getOrCreate(session, scope).restoreTried = true;
  return p.run(session, scope, text, 'c1');
}

function namesIn(written: string): string[] {
  return written
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) =>
      l
        .slice(2)
        .split(' - ')[0]
        .replace(/\s*\([^)]*\)$/, ''),
    );
}

describe('the count said beside the bottom of a ranking', () => {
  it('reads three lowest, bottom five and five smallest as counts', () => {
    expect(countFromText('What are my three lowest accounts?')).toBe(3);
    expect(countFromText('show me my bottom five customers')).toBe(5);
    expect(countFromText('who are my five smallest accounts')).toBe(5);
    expect(countFromText('my smallest 4 accounts')).toBe(4);
  });

  it('still reads no count from a window', () => {
    expect(countFromText('what were my lowest sales in the last three months')).toBeNull();
  });
});

describe('a question about the smallest accounts', () => {
  it('is read from the words', () => {
    for (const q of [
      'What are my three lowest accounts?',
      'who are my smallest customers',
      'show me my bottom five accounts',
      'Which of my accounts have the lowest sales?',
      'my lowest selling customers',
    ])
      expect(asksSmallestAccounts(q), q).toBe(true);
  });

  it('is not read from a lowest margin, a lowest growth or the smallest items', () => {
    for (const q of [
      'who are my largest accounts',
      'which accounts have the lowest margin',
      'my accounts with the lowest growth',
      'what are their smallest items',
      'what are the smallest product groups for Williams',
    ])
      expect(asksSmallestAccounts(q), q).toBe(false);
  });

  it('is a view the spoken tool can call', () => {
    expect(PORTFOLIO_VIEWS).toContain('smallest');
    expect(SPOKEN_PORTFOLIO_VIEWS).toContain('smallest');
    const tool = buildRealtimeToolSchemas().find((s) => s.name === 'GetPortfolio');
    expect(tool?.description).toContain('smallest');
    expect((tool?.parameters.properties.view as { enum?: string[] }).enum).toContain('smallest');
  });

  it('is kept as a whole-book question when the model refused it', () => {
    expect(guardRefusal('unsupported_request', 'what are my three lowest accounts', null)).toEqual({
      intent: 'portfolio',
      overridden: true,
      portfolioView: 'smallest',
    });
  });
});

describe('the smallest accounts view', () => {
  it('ranks ascending on sales in the last 12 months and keeps the count asked', async () => {
    const r = await router(new MockDataProvider(), new CacheService()).runPortfolio({ scope, view: 'smallest', topN: 2 });
    expect(r.entries.map((e) => e.name)).toEqual(ASCENDING.slice(0, 2));
    expect(r.entries[0].facts[0]).toMatchObject({ key: 'sales_this_year', display: '$323,081' });
  });

  it('is read with a fixed parameterised select over accounts with sales, smallest first', async () => {
    const sent: string[] = [];
    const scoped = async () => {
      const request = {
        input: () => request,
        query: async (text: string) => (
          sent.push(text),
          {
            recordset: [
              { name: 'Larger', custId: 5, rank: 300, currentSales: 300, previousSales: 200 },
              { name: 'Smaller', custId: 6, rank: 100, currentSales: 100, previousSales: 90 },
            ],
          }
        ),
      };
      return request as unknown as sql.Request;
    };
    const book = Array.from({ length: ID_BATCH + 10 }, (_, i) => i + 1);
    const rows = await getPortfolio(scoped, book, 'smallest', 3);
    expect(sent).toHaveLength(2);
    for (const text of sent) {
      expect(text).toMatch(/^\s*SELECT TOP/);
      expect(text).toContain('@entityId');
      expect(text).toContain('@p0');
      expect(text).toMatch(/CAST\(n\.CurrentAnnualSales AS float\) > 0/);
      expect(text).toMatch(/ORDER BY CAST\(n\.CurrentAnnualSales AS float\) ASC, n\.SystemCustID/);
    }
    // each batch comes back smallest first, and the merge across batches keeps that order
    expect(rows.map((r) => r.name)).toEqual(['Smaller', 'Larger']);
  });
});

describe('asked for the three lowest accounts', () => {
  it('answers the three smallest by sales, smallest first, under its own heading', async () => {
    const r = await ask('What are my three lowest accounts?');
    const written = r.answer?.written ?? '';
    expect(r.tool).toBe('GetPortfolio');
    expect(written).toContain('your smallest accounts by sales in the last 12 months');
    expect(namesIn(written)).toEqual(ASCENDING);
    expect(r.answer?.spoken).toMatch(/^Williams Collective is your smallest account/);
  });

  it('keeps two when two are asked', async () => {
    const r = await ask('who are my two smallest customers');
    expect(namesIn(r.answer?.written ?? '')).toEqual(ASCENDING.slice(0, 2));
  });

  it('is the smallest view even when the classifier reads it as the largest', async () => {
    const r = await ask('What are my three lowest accounts?', new ReadAsLargest());
    const written = r.answer?.written ?? '';
    expect(written).toContain('your smallest accounts by sales in the last 12 months');
    expect(written).not.toContain('your largest accounts');
    expect(namesIn(written)).toEqual(ASCENDING);
  });

  it('is the smallest view out loud, whichever view the spoken tool sent', async () => {
    for (const view of ['smallest', 'largest']) {
      const data = new MockDataProvider();
      const cache = new CacheService();
      const svc = new RealtimeService(
        new EntityResolutionService(data, cache),
        router(data, cache),
        new AnswerGenerationService(new FakeLlmProvider()),
        new ValidationService(),
        new NoResearchProvider(),
        new NoopResearchFindingsWriter(),
        new ConversationStateStore(),
      );
      const heard = 'What are my three lowest accounts?';
      const session = `v-${view}`;
      svc.noteUtterance(scope, session, 'user', heard);
      const { result } = await svc.executeToolCall(
        scope,
        { sessionId: session, callId: 'c1', name: 'GetPortfolio', arguments: { view, heard } },
        randomUUID(),
      );
      expect(result.written, view).toContain('your smallest accounts by sales in the last 12 months');
      expect(namesIn(result.written), view).toEqual(ASCENDING);
      expect(result.spoken, view).toContain('smallest');
    }
  });
});
