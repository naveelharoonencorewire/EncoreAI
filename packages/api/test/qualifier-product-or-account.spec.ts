import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, leavesTheAccountOpen, pointsAtTheProductHeld, readQualifierChoice, withTheProductNamed } from '@nudge/shared';
import type { Classification, IndustryDraft, SubjectInput, SubjectReading } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import type { ResearchProvider } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// a product asked about with an account in play reads two fair ways, so Nudge asks which before answering either

const ACCOUNT = 'Williams Collective';
const PRODUCT = 'SCP-X IP67';
const ASKED = `Give me three questions to ask that will help sell the ${PRODUCT}`;
const scope = scopeFromToken('dana');

class ReadsAProduct extends FakeLlmProvider {
  readonly readings: string[] = [];
  readonly trade: string[] = [];

  override async industry(question: string): Promise<IndustryDraft> {
    this.trade.push(question);
    return super.industry(question);
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (/this product/i.test(req.text))
      return { ...c, intent: 'recommendation', requiresClarification: false, alsoAsked: [] } as Classification;
    if (!req.text.includes(PRODUCT)) return c;
    return {
      ...c,
      intent: 'research',
      requiresClarification: false,
      alsoAsked: [],
      researchSubject: PRODUCT,
      researchNeeds: 'technical',
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }

  async subjectReading(input: SubjectInput): Promise<SubjectReading | null> {
    this.readings.push(input.question);
    return input.question.includes(PRODUCT) ? { about: 'product', name: PRODUCT } : { about: 'earlier', name: input.accountInPlay };
  }
}

const found: ResearchProvider = {
  look: async () => ({
    findings: [
      {
        claim: 'The SCP-X IP67 is a sealed DC power supply for mounting outside a panel.',
        tier: 'manufacturer' as const,
        sourceName: 'SolaHD',
        url: 'https://www.appleton.emerson.com/scp-x',
        publishedAt: null,
        fetchedAt: new Date().toISOString(),
      },
    ],
    message: null,
  }),
  explain: async () => null,
};

function typed(llm = new ReadsAProduct()) {
  const states = new ConversationStateStore();
  const p = pipeline({ llm, state: states, research: found });
  return { p, states, llm };
}

async function withTheAccount(p: ReturnType<typeof pipeline>, session: string): Promise<void> {
  const r = await p.run(session, scope, `How is ${ACCOUNT} doing?`, randomUUID());
  expect(r.resolvedCustomerName).toBe(ACCOUNT);
}

describe('the words that leave the account in play open', () => {
  it('asks of a product asked about or sold, and not of one pointed at the account or naming it', () => {
    expect(leavesTheAccountOpen(ASKED, ACCOUNT)).toBe(true);
    expect(leavesTheAccountOpen('Tell me about power supplies from Sola HD', ACCOUNT)).toBe(true);
    expect(leavesTheAccountOpen('I want to sell Lutron Vive', ACCOUNT)).toBe(true);
    expect(leavesTheAccountOpen('how do I sell them the SCP-X IP67', ACCOUNT)).toBe(false);
    expect(leavesTheAccountOpen('what is their SCP-X IP67 spend', ACCOUNT)).toBe(false);
    expect(leavesTheAccountOpen('how do I sell the SCP-X IP67 to Williams', ACCOUNT)).toBe(false);
    expect(leavesTheAccountOpen('SCP-X IP67 datasheet', ACCOUNT)).toBe(false);
  });

  it('reads "this product" as the product held', () => {
    expect(pointsAtTheProductHeld('Give me three questions on how to sell this product')).toBe(true);
    expect(pointsAtTheProductHeld('Give me three questions on how to sell')).toBe(false);
  });

  it('reads a pick by its label, its number or its words, and anything longer as a new question', () => {
    expect(readQualifierChoice(`For ${ACCOUNT}`, ACCOUNT)).toBe('account');
    expect(readQualifierChoice('In general', ACCOUNT)).toBe('general');
    expect(readQualifierChoice('1', ACCOUNT)).toBe('account');
    expect(readQualifierChoice('the second one', ACCOUNT)).toBe('general');
    expect(readQualifierChoice('for them', ACCOUNT)).toBe('account');
    expect(readQualifierChoice('not them, just generally', ACCOUNT)).toBe('general');
    expect(readQualifierChoice('just in general please', ACCOUNT)).toBe('general');
    expect(readQualifierChoice('what were their sales last quarter by product group', ACCOUNT)).toBeNull();
    expect(readQualifierChoice('no', ACCOUNT)).toBeNull();
  });
});

describe('a product asked about with an account in play, typed', () => {
  it('asks which, with two choices, before answering either', async () => {
    const { p, states } = typed();
    await withTheAccount(p, 's1');
    const r = await p.run('s1', scope, ASKED, randomUUID());
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(`Do you mean ${PRODUCT} for ${ACCOUNT}, or in general?`);
    expect(r.clarificationOptions).toEqual([`For ${ACCOUNT}`, 'In general']);
    expect(states.getOrCreate('s1', scope).pendingClarification?.expecting).toBe('qualifier');
  });

  it('answers the product with no account once in general is picked, and keeps the account in play', async () => {
    const { p, states } = typed();
    await withTheAccount(p, 's2');
    await p.run('s2', scope, ASKED, randomUUID());
    const r = await p.run('s2', scope, 'In general', randomUUID());
    expect(r.outcome).not.toBe('clarify');
    expect(r.intent).toBe('research');
    expect(r.resolvedCustomerName ?? null).toBeNull();
    expect(r.answer?.written ?? '').not.toContain(ACCOUNT);
    expect(r.spans.some((s) => (s.detail ?? '').includes('in general, with no account'))).toBe(true);
    expect(states.getOrCreate('s2', scope).pendingClarification ?? null).toBeNull();
    expect(states.getOrCreate('s2', scope).activeCustomer?.name).toBe(ACCOUNT);
  });

  it('answers how to sell it to the account once the account is picked, by its number, with the trade asked of the product and not the account', async () => {
    const { p, llm } = typed();
    await withTheAccount(p, 's3');
    await p.run('s3', scope, ASKED, randomUUID());
    const r = await p.run('s3', scope, '1', randomUUID());
    expect(r.outcome).not.toBe('clarify');
    expect(r.intent).toBe('recommendation');
    expect(r.resolvedCustomerName).toBe(ACCOUNT);
    expect(r.spans.some((s) => (s.detail ?? '').includes(`for ${ACCOUNT}`))).toBe(true);
    expect(llm.trade.length).toBe(1);
    expect(llm.trade[0]).toContain(PRODUCT);
    expect(llm.trade[0]).not.toContain('Williams');
  });

  it('drops the question for a reply that picks neither, and answers the reply', async () => {
    const { p, states } = typed();
    await withTheAccount(p, 's4');
    await p.run('s4', scope, ASKED, randomUUID());
    const r = await p.run('s4', scope, `What are ${ACCOUNT}'s sales this year?`, randomUUID());
    expect(r.outcome).not.toBe('clarify');
    expect(r.spans.some((s) => (s.detail ?? '').startsWith('resumed'))).toBe(false);
    expect(states.getOrCreate('s4', scope).pendingClarification?.expecting ?? null).not.toBe('qualifier');
  });

  it('asks of "this product" with the product just looked up, without reading the subject', async () => {
    const { p, states, llm } = typed();
    await withTheAccount(p, 's5');
    states.getOrCreate('s5', scope).heldProduct = { subject: PRODUCT, maker: 'SolaHD' };
    const r = await p.run('s5', scope, 'Give me three questions on how to sell this product', randomUUID());
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toContain(PRODUCT);
    expect(llm.readings).not.toContain('Give me three questions on how to sell this product');
  });

  it('asks when the model briefs the account in play on a product it never named', async () => {
    const llm = new ReadsAProduct();
    const briefs = Object.assign(Object.create(Object.getPrototypeOf(llm)), llm) as ReadsAProduct;
    briefs.classify = async (req) => {
      const c = await ReadsAProduct.prototype.classify.call(llm, req);
      return req.text.includes(PRODUCT) ? ({ ...c, intent: 'customer_briefing', researchSubject: null } as Classification) : c;
    };
    const { p } = typed(briefs);
    await withTheAccount(p, 's8');
    const r = await p.run('s8', scope, ASKED, randomUUID());
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toContain(PRODUCT);
  });

  it('never asks with no account in play, or when the words point at the account', async () => {
    const { p } = typed();
    const alone = await p.run('s6', scope, ASKED, randomUUID());
    expect(alone.outcome).not.toBe('clarify');
    await withTheAccount(p, 's7');
    const theirs = await p.run('s7', scope, `How do I sell them the ${PRODUCT}`, randomUUID());
    expect(theirs.clarificationQuestion ?? '').not.toContain('or in general');
  });
});

describe('a product asked about with an account in play, out loud', () => {
  function voice(llm = new ReadsAProduct()) {
    const data = new MockDataProvider();
    const cache = new CacheService();
    const state = new ConversationStateStore();
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(llm),
      new ValidationService(),
      found,
      new NoopResearchFindingsWriter(),
      state,
    );
    return { svc, state };
  }

  async function asked(svc: RealtimeService, session: string) {
    await svc.executeToolCall(
      scope,
      { sessionId: session, callId: 'c1', name: 'GetCustomerBriefing', arguments: { customerName: ACCOUNT } },
      'p1',
    );
    return svc.executeToolCall(
      scope,
      {
        sessionId: session,
        callId: 'c2',
        name: 'LookUpPublished',
        arguments: { subject: PRODUCT, needs: 'technical', asked: ASKED, heard: ASKED },
      },
      'p2',
    );
  }

  it('asks the same question out loud', async () => {
    const { svc } = voice();
    const out = await asked(svc, 'v1');
    expect(out.result.outcome).toBe('clarify');
    expect(String(out.result.spoken ?? '')).toContain('or in general');
  });

  it('answers in general when the rep says so', async () => {
    const { svc, state } = voice();
    await asked(svc, 'v2');
    const out = await svc.executeToolCall(
      scope,
      { sessionId: 'v2', callId: 'c3', name: ASK_TOOL, arguments: { asked: 'in general', heard: 'in general' } },
      'p3',
    );
    expect(out.result.outcome).not.toBe('clarify');
    expect(String(out.result.spoken ?? '')).not.toContain(ACCOUNT);
    expect(state.getOrCreate('v2', scope).activeCustomer?.name).toBe(ACCOUNT);
  });

  it('answers for the account when the rep says the first one', async () => {
    const { svc } = voice();
    await asked(svc, 'v3');
    const out = await svc.executeToolCall(
      scope,
      { sessionId: 'v3', callId: 'c3', name: ASK_TOOL, arguments: { asked: 'the first one', heard: 'the first one' } },
      'p3',
    );
    expect(out.result.outcome).not.toBe('clarify');
    expect(out.spans.some((s) => (s.detail ?? '').includes(`for ${ACCOUNT}`))).toBe(true);
  });
});

describe('a qualifier pick resumes the question, and never reads the pick as it', () => {
  const MAKER_ASKED = 'TEll me about the products sola hd sell';
  const TRADE_ASKED = 'Tell me about power supplies from Sola HD';

  class ReadsAMaker extends ReadsAProduct {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      if (!/sola hd/i.test(req.text)) return c;
      const asTrade = req.text === TRADE_ASKED;
      return {
        ...c,
        intent: asTrade ? 'industry_knowledge' : 'research',
        requiresClarification: false,
        alsoAsked: [],
        researchSubject: 'Sola HD',
        researchNeeds: 'background',
        entities: { ...c.entities, customerName: null },
      } as Classification;
    }

    override async subjectReading(input: SubjectInput): Promise<SubjectReading | null> {
      this.readings.push(input.question);
      return /sola hd/i.test(input.question) ? { about: 'product', name: 'Sola HD' } : super.subjectReading(input);
    }
  }

  it('looks a maker up in general and keeps the account in play, where the pick alone profiled the maker as a company', async () => {
    const { p, states } = typed(new ReadsAMaker());
    await withTheAccount(p, 'q1');
    const asked = await p.run('q1', scope, MAKER_ASKED, randomUUID());
    expect(asked.outcome).toBe('clarify');
    const r = await p.run('q1', scope, 'In general', randomUUID());
    expect(r.spans.some((s) => (s.detail ?? '').includes('profiled and planned for'))).toBe(false);
    const state = states.getOrCreate('q1', scope);
    expect(state.outsideCompany ?? null).toBeNull();
    expect(state.activeCustomer?.name).toBe(ACCOUNT);
  });

  it('asks the trade the question held once in general is picked, and not the words of the pick', async () => {
    const llm = new ReadsAMaker();
    const { p } = typed(llm);
    await withTheAccount(p, 'q2');
    const asked = await p.run('q2', scope, TRADE_ASKED, randomUUID());
    expect(asked.outcome).toBe('clarify');
    llm.trade.length = 0;
    await p.run('q2', scope, 'In general', randomUUID());
    expect(llm.trade.length).toBeGreaterThan(0);
    expect(llm.trade[0]).toContain('Sola HD');
    expect(llm.trade[0]).not.toBe('In general');
  });

  it('takes the product asked about as a name when checking a recommendation for invented figures', () => {
    const v = new ValidationService();
    const bundle = {
      customer: { custId: 1, name: ACCOUNT, customerType: null },
      asOf: 'June 2025',
      line: 'Electronics',
      narrowerThanLine: PRODUCT,
      lineBought: null,
      application: null,
      pool: null,
      strengths: [],
      gaps: [],
      makersTheyBuy: [],
      whispers: [],
      facts: [{ value: 402_317, display: '$402,317' }],
      partial: false,
    } as unknown as Parameters<ValidationService['validateRecommendation']>[1];
    const said = (s: string) => ({ spoken: s, written: s, factualClaims: [], suggestedTalkingPoints: [] });
    expect(
      v.validateRecommendation(
        said(`${ACCOUNT} bought $402,317; ask where the ${PRODUCT} could go, as the IP67 rating suits a wet plant.`),
        bundle,
      ).ok,
    ).toBe(true);
    expect(v.validateRecommendation(said(`${ACCOUNT} could buy 67 more of the ${PRODUCT}.`), bundle).ok).toBe(false);
  });
});

describe('a trade answer about the product asked never holds it as a company', () => {
  const WRITTEN = 'Machine builders mount the SCP-X IP67 outside the panel, which saves an enclosure.';

  class AnswersAboutIt extends ReadsAProduct {
    override async industry(question: string): Promise<IndustryDraft> {
      const d = await super.industry(question);
      return { ...d, written: WRITTEN, spoken: WRITTEN };
    }

    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      if (!req.text.includes(PRODUCT)) return c;
      return { ...c, intent: 'industry_knowledge', researchSubject: PRODUCT } as Classification;
    }
  }

  it('keeps the account in play after in general is picked for "this product"', async () => {
    const { p, states } = typed(new AnswersAboutIt());
    await withTheAccount(p, 'h1');
    states.getOrCreate('h1', scope).heldProduct = { subject: PRODUCT, maker: 'SolaHD' };
    const asked = await p.run('h1', scope, 'Give me three questions on how to sell this product', randomUUID());
    expect(asked.outcome).toBe('clarify');
    await p.run('h1', scope, 'In general', randomUUID());
    const state = states.getOrCreate('h1', scope);
    expect(state.outsideCompany ?? null).toBeNull();
    expect(state.activeCustomer?.name).toBe(ACCOUNT);
  });

  it('holds nothing as the company next when the trade is asked about the product just looked up', async () => {
    const { p, states } = typed(new AnswersAboutIt());
    states.getOrCreate('h2', scope).heldProduct = { subject: PRODUCT, maker: 'SolaHD' };
    const r = await p.run('h2', scope, ASKED, randomUUID());
    expect(r.intent).toBe('industry_knowledge');
    expect(states.getOrCreate('h2', scope).outsideCompany ?? null).toBeNull();
  });
});

describe('a product question resumed for the account answers the product first', () => {
  it('writes the product into "this product"', () => {
    expect(withTheProductNamed('Give me three questions on how to sell this product', PRODUCT)).toBe(
      `Give me three questions on how to sell the ${PRODUCT}`,
    );
    expect(withTheProductNamed(ASKED, PRODUCT)).toBe(ASKED);
  });

  it('asks the trade about the product by name after "this product" is resumed for the account', async () => {
    const { p, states, llm } = typed();
    await withTheAccount(p, 'f1');
    states.getOrCreate('f1', scope).heldProduct = { subject: PRODUCT, maker: 'SolaHD' };
    await p.run('f1', scope, 'Give me three questions on how to sell this product', randomUUID());
    llm.trade.length = 0;
    await p.run('f1', scope, `For ${ACCOUNT}`, randomUUID());
    expect(llm.trade.length).toBe(1);
    expect(llm.trade[0]).toContain(PRODUCT);
    expect(llm.trade[0]).not.toMatch(/this product/i);
  });

  it('says plainly that their data cannot place a product in any group, and gives no figures of theirs', async () => {
    const { p } = typed();
    await withTheAccount(p, 'f2');
    await p.run('f2', scope, ASKED, randomUUID());
    const r = await p.run('f2', scope, `For ${ACCOUNT}`, randomUUID());
    expect(r.intent).toBe('recommendation');
    expect(r.answer?.written ?? '').toContain(`I can't match ${PRODUCT} to any product group in the data for ${ACCOUNT}`);
    expect(r.answer?.written ?? '').not.toMatch(/\$\d/);
  });
});

describe('a product the model names as a group none of theirs matches', () => {
  class NamesTheProduct extends ReadsAProduct {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return req.text.includes(PRODUCT) ? ({ ...c, entities: { ...c.entities, productName: PRODUCT } } as Classification) : c;
    }
  }

  it('still says plainly that their data cannot place it, where it led with their biggest line', async () => {
    const { p } = typed(new NamesTheProduct());
    await withTheAccount(p, 'f3');
    await p.run('f3', scope, ASKED, randomUUID());
    const r = await p.run('f3', scope, `For ${ACCOUNT}`, randomUUID());
    expect(r.intent).toBe('recommendation');
    expect(r.answer?.written ?? '').toContain(`I can't match ${PRODUCT} to any product group`);
  });
});
