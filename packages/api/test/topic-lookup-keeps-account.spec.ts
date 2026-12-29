import { describe, it, expect } from 'vitest';
import { readsAsACompany } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import type { ResearchProvider } from '../src/research/research.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';
import { tradeSearchOver } from './support/trade-search';

// the spoken model can send a published lookup on a kind of business with no company named, and that leaves the account in play where it was

const ACCOUNT = 'Williams Collective';

class Researches extends FakeLlmProvider {
  constructor(private readonly subject: string) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text.includes(ACCOUNT)) return c;
    return {
      ...c,
      intent: 'research',
      requiresClarification: false,
      alsoAsked: [],
      researchSubject: this.subject,
      researchNeeds: 'background',
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }
}

const found: ResearchProvider = {
  look: async () => ({
    findings: [
      {
        claim: 'Commercial electrical contractors commonly buy lighting controls, distribution equipment and wire.',
        tier: 'trade_press' as const,
        sourceName: 'Electrical Contractor',
        url: 'https://www.ecmag.com/example',
        publishedAt: null,
        fetchedAt: new Date().toISOString(),
      },
    ],
    message: null,
  }),
  explain: async () => null,
};

const scope = scopeFromToken('dana');

async function lookUp(subject: string, asked: string): Promise<{ state: ConversationStateStore; spoken: string }> {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const state = new ConversationStateStore();
  const voice = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new Researches(subject), tradeSearchOver(new Researches(subject))),
    new ValidationService(),
    found,
    new NoopResearchFindingsWriter(),
    state,
  );
  await voice.executeToolCall(
    scope,
    { sessionId: 'v', callId: 'c1', name: 'GetCustomerBriefing', arguments: { customerName: ACCOUNT } },
    'p1',
  );
  const out = await voice.executeToolCall(
    scope,
    { sessionId: 'v', callId: 'c2', name: 'LookUpPublished', arguments: { subject, needs: 'background', asked, heard: asked } },
    'p2',
  );
  expect(out.result.outcome).toBe('answered');
  return { state, spoken: String(out.result.spoken ?? '') };
}

describe('a spoken lookup on a kind of business', () => {
  it('keeps the account in play', async () => {
    const { state } = await lookUp('general contractors in Chicago', 'Look up what is published about general contractors in Chicago.');
    expect(state.getOrCreate('v', scope).activeCustomer?.name).toBe(ACCOUNT);
    expect(state.getOrCreate('v', scope).outsideCompany ?? null).toBeNull();
  });

  it('never says the kind of business is not one of their accounts', async () => {
    const { spoken } = await lookUp('general contractors in Chicago', 'Look up what is published about general contractors in Chicago.');
    expect(spoken).not.toContain('not one of your accounts');
  });

  // a maker's product line is something the rep sells, so the question after it is about selling the line, not calling on a company
  it('never says a maker or its product line is not one of their accounts, nor carries it as who "them" means', async () => {
    for (const subject of ['Lutron Vive', 'Lutron', 'Sola HD', 'SolaHD', 'Schneider Electric']) {
      const { state, spoken } = await lookUp(subject, `Tell me more about ${subject}.`);
      expect(spoken, subject).not.toContain('not one of your accounts');
      expect(state.getOrCreate('v', scope).outsideCompany ?? null, subject).toBeNull();
      expect(state.getOrCreate('v', scope).activeCustomer?.name, subject).toBe(ACCOUNT);
    }
  });

  it('still lets the account go for a company outside the book, and says so', async () => {
    const { state, spoken } = await lookUp('Kestrel Electrical', 'Look up what is published about Kestrel Electrical.');
    expect(state.getOrCreate('v', scope).activeCustomer).toBeNull();
    expect(state.getOrCreate('v', scope).outsideCompany).toBe('Kestrel Electrical');
    expect(spoken).toMatch(/^Kestrel Electrical isn't one of your accounts, so this is from their published pages\./);
  });
});

describe('what reads as a company', () => {
  it('is a name, not a kind of business', () => {
    for (const name of ['WeatherTech', 'Kestrel Electrical', 'ENS electrical', 'Smith & Sons', 'Bank of America', '3M'])
      expect(readsAsACompany(name), name).toBe(true);
    for (const kind of [
      'general contractors in Chicago',
      'General contractors in Chicago',
      'hospital construction trends',
      'Commercial electrical contractors',
      '',
    ])
      expect(readsAsACompany(kind), kind).toBe(false);
  });
});
