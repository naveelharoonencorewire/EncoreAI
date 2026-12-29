import { describe, it, expect } from 'vitest';
import { webLookupQuestion } from '@nudge/shared';
import type { Classification, IndustryDraft } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import type { ResearchProvider } from '../src/research/research.provider';
import { pipeline } from './support/pipeline';

// the most recent subject is what a follow-up asks about, a trade answer or a company outside the book, not the account left in play behind it

const ACCOUNT = 'Williams Collective';

// the live model carries the account named earlier into any question that names nobody, as it did for these follow-ups
class CarriesTheAccount extends FakeLlmProvider {
  readonly asked: string[] = [];

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const plain = { ...c, requiresClarification: false, alsoAsked: [] };
    if (req.text.includes(ACCOUNT)) return { ...plain, intent: 'customer_briefing', entities: { ...c.entities, customerName: ACCOUNT } };
    if (/questions to ask/i.test(req.text))
      return { ...plain, intent: 'industry_knowledge', entities: { ...c.entities, customerName: null } };
    if (/weather ?tech/i.test(req.text))
      return {
        ...plain,
        intent: 'research',
        researchSubject: 'WeatherTech',
        researchNeeds: 'background',
        researchSite: 'Bolingbrook, Illinois',
        entities: { ...c.entities, customerName: null },
      } as Classification;
    return { ...plain, intent: 'recommendation', entities: { ...c.entities, customerName: ACCOUNT } };
  }

  override async industry(question: string): Promise<IndustryDraft> {
    this.asked.push(question);
    return super.industry(question);
  }
}

const found: ResearchProvider = {
  look: async () => ({
    findings: [
      {
        claim: 'WeatherTech lists its corporate headquarters and a factory in Bolingbrook.',
        tier: 'trade_press' as const,
        sourceName: 'WeatherTech',
        url: 'https://www.weathertech.com/about-us.html',
        publishedAt: null,
        fetchedAt: new Date().toISOString(),
      },
    ],
    message: null,
  }),
  explain: async () => null,
};

const scope = scopeFromToken('dana');

async function afterTheTrade(session: string, llm: CarriesTheAccount) {
  const p = pipeline({ llm });
  await p.run(session, scope, `Tell me about ${ACCOUNT}`, 'c1');
  const trade = await p.run(session, scope, 'What are the questions to ask if I want to sell Lighting Control?', 'c2');
  expect(trade.intent).toBe('industry_knowledge');
  return p;
}

describe('what fits, asked straight after a trade answer', () => {
  it('stays with the trade when it names nothing of the account', async () => {
    const llm = new CarriesTheAccount();
    const p = await afterTheTrade('fit', llm);
    const r = await p.run('fit', scope, 'Which products are a good fit?', 'c3');
    expect(r.intent).toBe('industry_knowledge');
    expect(llm.asked).toHaveLength(2);
  });

  it('goes to the account when the words point at them or at their figures', async () => {
    for (const asked of ['Which products are a good fit for them?', 'Which products would be a good fit given the orders so far?']) {
      const llm = new CarriesTheAccount();
      const p = await afterTheTrade(asked, llm);
      const r = await p.run(asked, scope, asked, 'c3');
      expect(r.intent, asked).toBe('recommendation');
      expect(r.resolvedCustomerName, asked).toBe(ACCOUNT);
    }
  });

  it('goes to the account with no trade answer before it', async () => {
    const p = pipeline({ llm: new CarriesTheAccount() });
    await p.run('no-trade', scope, `Tell me about ${ACCOUNT}`, 'c1');
    const r = await p.run('no-trade', scope, 'Which products are a good fit?', 'c2');
    expect(r.intent).toBe('recommendation');
    expect(r.resolvedCustomerName).toBe(ACCOUNT);
  });
});

describe('"them" straight after research on a company outside the book', () => {
  it('means that company, not the account left in play before it', async () => {
    const p = pipeline({ llm: new CarriesTheAccount(), research: found });
    await p.run('wt', scope, `Tell me about ${ACCOUNT}`, 'c1');
    const asked = await p.run('wt', scope, 'What can you tell me about the weather tech building in Bolingbrook Illinois?', 'c2');
    expect(asked.outcome).toBe('clarify');
    expect(asked.clarificationQuestion).toBe(webLookupQuestion('WeatherTech'));
    const looked = await p.run('wt', scope, 'yes', 'c2b');
    expect(looked.intent).toBe('research');
    expect(looked.answer?.spoken ?? '').toContain('not one of your accounts');
    const r = await p.run('wt', scope, 'What electrical products could I sell them?', 'c3');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBeNull();
    expect(r.answer?.spoken ?? '').toMatch(/^WeatherTech isn't one of your accounts, so this is from their published pages\./);
    expect(r.answer?.written ?? '').not.toContain(ACCOUNT);
  });

  it('lets the company go once the rep names their account again', async () => {
    const p = pipeline({ llm: new CarriesTheAccount(), research: found });
    await p.run('wt-back', scope, `Tell me about ${ACCOUNT}`, 'c1');
    await p.run('wt-back', scope, 'What can you tell me about the weather tech building in Bolingbrook Illinois?', 'c2');
    const r = await p.run('wt-back', scope, `What electrical products could I sell ${ACCOUNT}?`, 'c3');
    expect(r.resolvedCustomerName).toBe(ACCOUNT);
  });
});

// a company typed in lower case and misspelt names nothing the guard sees, so it is answered as the trade with the company still its subject
class TypedLoosely extends CarriesTheAccount {
  constructor(
    private readonly subject = 'Weather Etch building',
    private readonly sellAsTrade = false,
  ) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const looked = (subject: string): Classification =>
      ({
        ...c,
        intent: 'research',
        researchSubject: subject,
        researchNeeds: 'background',
        entities: { ...c.entities, customerName: null },
      }) as Classification;
    if (/weather etch/i.test(req.text)) return looked(this.subject);
    if (/arc flash/i.test(req.text)) return looked('Arc Flash Safety');
    // the classifier files the same follow-up as trade knowledge one time in four
    if (this.sellAsTrade && /could I sell them/i.test(req.text))
      return { ...c, intent: 'industry_knowledge', entities: { ...c.entities, customerName: null } } as Classification;
    return c;
  }

  override async industry(question: string): Promise<IndustryDraft> {
    this.asked.push(question);
    if (/arc flash/i.test(question)) {
      const said =
        'Arc flash safety starts with a hazard study. Most plants label each panel for Arc Flash, since arc flash injuries come from opened gear.';
      return { spoken: said, written: said };
    }
    const said =
      'Listings for Weathertech mention molding work. You probably mean WeatherTech, whose Bolingbrook campus has molding lines, and WeatherTech runs a large warehouse. (weathertech.com)';
    return { spoken: said, written: said };
  }
}

describe('"them" straight after a trade answer about a company typed too loosely to search for', () => {
  // the three subjects the model gave the same question
  it.each([
    ['Weather Etch building', false],
    ['Weather Etch Building', false],
    ['weather etch building in bolingbrook Illinois', false],
    ['Weather Etch building', true],
  ])(
    'means that company, not the account left in play, when the subject reads "%s" (the follow-up read as the trade: %s)',
    async (subject, sellAsTrade) => {
      const p = pipeline({ llm: new TypedLoosely(subject, sellAsTrade) });
      await p.run('wt-loose', scope, `Tell me about ${ACCOUNT}`, 'c1');
      const looked = await p.run('wt-loose', scope, 'What can you tell me about the weather etch building in bolingbrook Illinois?', 'c2');
      expect(looked.intent).toBe('industry_knowledge');
      const r = await p.run('wt-loose', scope, 'What electrical products could I sell them?', 'c3');
      expect(r.outcome).toBe('answered');
      expect(r.resolvedCustomerName).toBeNull();
      expect(r.answer?.spoken ?? '').toMatch(/^WeatherTech isn't one of your accounts, so this is from their published pages\./);
      expect(r.answer?.written ?? '').not.toContain(ACCOUNT);
    },
  );

  it('keeps the account when the trade answer was about a topic, not a company, even one it capitalises', async () => {
    const p = pipeline({ llm: new TypedLoosely() });
    await p.run('arc', scope, `Tell me about ${ACCOUNT}`, 'c1');
    const looked = await p.run('arc', scope, 'what should I know about arc flash safety?', 'c2');
    expect(looked.intent).toBe('industry_knowledge');
    const r = await p.run('arc', scope, 'What electrical products could I sell them?', 'c3');
    expect(r.resolvedCustomerName).toBe(ACCOUNT);
  });
});
