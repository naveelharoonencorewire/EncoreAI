import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOTHING_QUOTABLE, productAskOf, TRADE_FORM_MARKER, UNCONFIRMED_LINE } from '@nudge/shared';
import type { Classification, SubjectInput, SubjectReading } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { ConversationStateStore } from '../src/conversation/state.store';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { NO_CHART } from '../src/pipeline/chart-request';
import { OpenAiResearchProvider } from '../src/research/openai-research.provider';
import { pipeline } from './support/pipeline';

type Evidence = { url: string; claim: string; page: string; finalUrl?: string };
type Question = { text: string; subject: string; evidence: Evidence[] };

const comparison: Question[] = [
  {
    text: 'Hey Nudge, can you explain the differences between the PECO T8168-1 and the T8168B-2, and under what circumstances I should recommend one over the other?',
    subject: 'PECO T8168-1',
    evidence: [
      {
        url: 'https://www.pecocontrolsystems.com/t8168-1.pdf',
        claim: 'Choose the T8168-1 for compatible standalone proportional control.',
        page: 'T8168-1 proportional controller. Contact & Support PECO Control Systems.',
      },
      {
        url: 'https://www.pecocontrolsystems.com/t8168b-2.pdf',
        claim: 'Choose the T8168B-2 for BACnet building automation integration.',
        page: 'T8168B-2 BACnet controller. © Astronics PECO. pecocontrolsystems.com',
      },
    ],
  },
  {
    text: 'compare the schneider electric atv320u15n4b and atv320u15n4c, and when should i recommend each?',
    subject: 'Schneider Electric ATV320U15N4B',
    evidence: [
      {
        url: 'https://www.se.com/atv320u15n4b',
        claim: 'Choose the ATV320U15N4B if the panel calls for the book form factor.',
        page: 'ATV320U15N4B book drive. © 2026 Schneider Electric. se.com',
      },
      {
        url: 'https://www.se.com/atv320u15n4c',
        claim: 'Choose the ATV320U15N4C if the panel calls for the compact form factor.',
        page: 'ATV320U15N4C compact drive. © 2026 Schneider Electric. se.com',
      },
    ],
  },
];

const lifecycle: Question[] = [
  {
    text: 'Hey Nudge, my customer has a building with 150 older PECO T158 and T168 thermostats. Are these products still available, and what should I recommend as replacements?',
    subject: 'PECO T158 and T168 thermostats',
    evidence: [
      {
        url: 'https://www.pecocontrolsystems.com/home/thermostats/hvac/t158-t168-thermostat',
        claim: 'PECO discontinued the T158 and T168 and recommends the T8168-1 as their replacement.',
        page: 'T158 and T168 discontinued. Recommended replacement T8168-1. Contact information PECO Control Systems.',
      },
      {
        url: 'https://www.pecocontrolsystems.com/replacement-guide.pdf',
        claim: 'Replacing either thermostat requires relays if the original thermostat switches line voltage to the fan.',
        page: 'T158 and T168 replacement guide. © 2025 PECO, INC. pecocontrolsystems.com. Relays required for line-voltage fans.',
      },
    ],
  },
  {
    text: 'is the schneider electric atv312 drive still available, and what should i recommend as a replacement?',
    subject: 'Schneider Electric ATV312 drive',
    evidence: [
      {
        url: 'https://www.se.com/ca/en/faqs/FA369481/',
        claim: 'Schneider Electric discontinued the ATV312 and recommends the ATV320 series as its successor.',
        page: 'ATV312 discontinued. ATV320 successor. © 2026 Schneider Electric. se.com',
      },
    ],
  },
];

const hotel = [
  {
    name: 'PECO',
    text: "Hey Nudge, I'm working with an HVAC contractor who's renovating a 200-room hotel. They want to reduce energy consumption when rooms are unoccupied. What PECO thermostats would you recommend and why?",
    url: 'https://www.pecocontrolsystems.com/home/thermostats/hvac/t8532occ-thermostat',
    claim: 'Consider the T8532OCC for compatible guest-room equipment because its occupancy sensor enables setback.',
  },
  {
    name: 'Honeywell',
    text: 'My HVAC contractor is renovating a hotel and wants to reduce energy use in empty rooms. What Honeywell thermostat would you recommend and why?',
    url: 'https://buildings.honeywell.com/content/dam/hbtbt/en/documents/document-lists/inncom/user-guides/E7-User-Guide.pdf',
    claim: 'Consider the INNCOM e7 where the room equipment and occupancy-control setup are compatible.',
  },
];

class ResearchClassification extends FakeLlmProvider {
  constructor(
    private readonly subject: string,
    private readonly needs: 'technical' | 'availability',
    private readonly alsoAsked?: Classification['alsoAsked'],
  ) {
    super();
  }

  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    return {
      ...(await super.classify(req)),
      intent: 'research',
      researchSubject: this.subject,
      researchNeeds: this.needs,
      requiresClarification: false,
      alsoAsked: this.alsoAsked,
    };
  }
}

const breakerQuestion = 'what is the difference between a gfci breaker and an afci breaker';
const exportedBreakerQuestion = 'What is the difference between a GFCI breaker and an AFCI breaker?';
const exportedSalesQuestion = 'Show monthly sales for 1ST GEN REALTY as a chart';
const breakerEvidence: Evidence[] = [
  {
    url: 'https://www.osha.gov/etools/construction/electrical-incidents/ground-fault-circuit-interrupters/',
    claim: 'A GFCI breaker trips on ground-fault current to reduce the risk of electric shock.',
    page: '',
  },
  {
    url: 'https://www.cpsc.gov/s3fs-public/5133.pdf',
    claim: 'An AFCI breaker detects hazardous arcing and trips to reduce the risk of an electrical fire.',
    page: '',
  },
];

const breakerSalesQuestion = 'Give me questions to ask and compare GFCI breakers and AFCI breakers.';

class BreakerClassification extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    if (req.text === breakerQuestion || req.text === breakerSalesQuestion) {
      const read = await new ResearchClassification('GFCI and AFCI breakers', 'technical').classify(req);
      return { ...read, informationSource: 'web', entities: { ...read.entities, customerName: null } };
    }
    return super.classify(req);
  }

  async subjectReading(input: SubjectInput): Promise<SubjectReading | null> {
    if (input.question === breakerQuestion) return { about: 'trade', name: null };
    if (input.question === breakerSalesQuestion) return { about: 'trade', name: 'breakers' };
    return null;
  }
}

class ExportedBreakerClassification extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const read = await super.classify(req);
    if (req.text !== exportedBreakerQuestion) return read;
    return {
      ...read,
      intent: 'industry_knowledge',
      informationSource: req.state?.activeCustomer ? 'ambiguous' : 'web',
      requiresClarification: false,
      entities: { ...read.entities, customerName: null },
    };
  }

  async subjectReading(input: SubjectInput): Promise<SubjectReading | null> {
    return input.question === exportedBreakerQuestion ? { about: 'trade', name: 'breaker' } : null;
  }
}

class ExportedAccountData extends MockDataProvider {
  override async listCustomers(custIds: number[]) {
    return (await super.listCustomers(custIds)).map((customer) =>
      customer.custId === 1 ? { ...customer, name: '1ST GEN REALTY' } : customer,
    );
  }
}

function searchWith(evidence: Evidence[], detailEvidence = evidence, retryEvidence = evidence) {
  const ask = vi.fn(async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { input: string; instructions?: string };
    const used = body.input.includes('The first lookup did not yield a usable technical source')
      ? retryEvidence
      : body.input.includes('Give a detailed technical comparison')
        ? detailEvidence
        : evidence;
    let text = '';
    const annotations = used.map(({ claim, url }) => {
      text += claim;
      const start_index = text.length;
      text += ` ([source](${url}))`;
      return { type: 'url_citation', url, start_index, end_index: text.length };
    });
    if (body.instructions) text += `\n${TRADE_FORM_MARKER}\n${used.map((item) => item.claim).join(' ')}`;
    return new Response(JSON.stringify({ output: [{ content: [{ type: 'output_text', text, annotations }] }] }));
  });
  vi.stubGlobal('fetch', ask);
  const read = vi.fn(async (url: string) => {
    const item = [...evidence, ...detailEvidence, ...retryEvidence].find((entry) => entry.url === url);
    return item ? { text: item.page, finalUrl: item.finalUrl ?? url } : { failed: 'dead' as const };
  });
  // Leave the configured manufacturer list empty so both brands exercise verification of unfamiliar domains.
  const research = new OpenAiResearchProvider({ apiKey: 'test', model: 'gpt-5-mini', productPageReader: read });
  const request = (index = 0) => JSON.parse(ask.mock.calls[index][1].body) as { input: string; instructions?: string };
  return { research, read, ask, request, prompt: () => request().input };
}

const scope = scopeFromToken('dana');
afterEach(() => vi.unstubAllGlobals());

describe('manufacturer evidence in product questions', () => {
  it('keeps the verified model and looks for only the missing model on the retry', async () => {
    const { text, subject, evidence } = comparison[0];
    const staleNote = { ...evidence[0], claim: 'T8168B-2 documentation was not provided, so no source-backed difference can be stated.' };
    const { research, ask, request } = searchWith([evidence[1]], [evidence[1]], [evidence[0], staleNote]);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'technical') });
    const result = await p.run('partial-model-comparison', scope, text, 'compare');
    expect(result.outcome).toBe('answered');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(request(1).input).toContain('Missing models: T8168-1.');
    expect(result.answer?.written).toContain(evidence[0].url);
    expect(result.answer?.written).toContain(evidence[1].url);
    expect(result.answer?.written).not.toContain(staleNote.claim);
  });

  it('answers which PECO model to recommend without offering the same question again', async () => {
    const { text, subject, evidence } = comparison[0];
    const { research } = searchWith(evidence);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'technical', [{ intent: 'recommendation' }]) });
    const result = await p.run('comparison-recommendation', scope, text, 'comparison');
    expect(result.outcome).toBe('answered');
    expect(result.answer?.written).toContain('T8168B-2');
    expect(result.answer?.written).not.toContain('You also asked');
  });

  it.each(comparison)(
    'recovers an exact comparison from manufacturer documents after an unverified search: $subject',
    async ({ text, subject, evidence }) => {
      const unverified = [{ url: 'https://reseller-parts.com/catalog', claim: 'Reseller-only claim.', page: 'Distributor listing.' }];
      const { research, ask, request } = searchWith(unverified, unverified, evidence);
      const p = pipeline({ research, llm: new ResearchClassification(subject, 'technical') });
      const result = await p.run('comparison-retry', scope, text, 'comparison');
      expect(result.outcome).toBe('answered');
      expect(ask).toHaveBeenCalledTimes(2);
      expect(request(1).input).toContain('original manufacturer product page or datasheet');
      expect(result.answer?.written).toContain(evidence[0].url);
      expect(result.answer?.written).toContain(evidence[1].url);
      expect(result.answer?.written).not.toContain(unverified[0].claim);
    },
  );

  it.each(comparison)('answers when to choose each model: $subject', async ({ text, subject, evidence }) => {
    const { research, read, prompt } = searchWith(evidence);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'technical') });
    const result = await p.run('comparison', scope, text, 'compare');
    expect(result.intent).toBe('research');
    expect(prompt().split('\n')[0]).toMatch(/^Compare "[^"]+" and "[A-Z\d-]+" on what their manufacturers publish\.$/i);
    expect(prompt()).toContain('Lead with when to choose each model');
    expect(read).toHaveBeenCalledTimes(2);
    for (const { claim, url } of evidence) {
      expect(result.answer?.spoken).toContain(claim);
      expect(result.answer?.written).toContain(url);
    }
  });

  it('keeps both choices and critical checks out of a long model comparison', async () => {
    const { text, subject, evidence } = comparison[0];
    const checks = [
      { ...evidence[0], claim: 'Compatibility check: Confirm the unit uses 24 VAC.' },
      { ...evidence[1], claim: 'Compatibility check: Confirm the controller supports the site’s BACnet network.' },
    ];
    const extra = { ...evidence[0], claim: 'Choose the T8168-1 for a compatible stand-alone application.' };
    const { research, prompt } = searchWith([
      { ...evidence[0], claim: 'Secondary detail: Read the temperature range in the manual.' },
      evidence[0],
      extra,
      evidence[1],
      ...checks,
    ]);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'technical') });
    const result = await p.run('short-comparison', scope, text, 'short-comparison');
    expect(prompt()).toContain('at most four short lines');
    expect(result.answer?.factualClaims).toHaveLength(4);
    for (const { claim, url } of [...evidence, ...checks]) {
      expect(result.answer?.spoken).toContain(claim);
      expect(result.answer?.written).toContain(url);
    }
    expect(result.answer?.written).not.toContain(extra.claim);
    expect(result.answer?.written).not.toContain('Secondary detail');
    expect(result.answer?.spoken.match(/According to/g)).toHaveLength(1);
  });

  it.each(lifecycle)('keeps lifecycle facts even when the classifier hears availability: $subject', async ({ text, subject, evidence }) => {
    const { research, prompt } = searchWith(evidence);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'availability') });
    const result = await p.run('lifecycle', scope, text, 'replace');
    expect(prompt()).toContain('manufacturer lifecycle and replacement guidance');
    expect(result.answer?.written).not.toContain(UNCONFIRMED_LINE);
    for (const { claim, url } of evidence) {
      expect(result.answer?.spoken).toContain(claim);
      expect(result.answer?.written).toContain(url);
    }
  });

  it.each(hotel)('keeps sourced $name recommendations for a new application', async ({ text, url, claim }) => {
    const { research, prompt } = searchWith([{ url, claim, page: '' }]);
    const result = await pipeline({ tradeSearch: research, research }).run('hotel', scope, text, 'recommend');
    expect(result.intent).toBe('recommendation');
    expect(prompt()).toContain(text);
    expect(result.answer?.written).toContain(claim);
    expect(result.answer?.written).toContain(url);
  });

  it('does not turn distributor listings, redirects or mismatched models into lifecycle evidence', async () => {
    const { text, subject, evidence } = lifecycle[0];
    const { research } = searchWith([
      { url: 'https://www.grainger.com/t158', page: evidence[0].page, claim: 'The model is in stock.' },
      { ...evidence[0], finalUrl: 'https://parts-reseller.com/t158' },
      { ...evidence[1], page: 'Contact PECO Control Systems. T1580 and T1680 were discontinued.' },
      {
        url: 'https://parts-reseller.com/copied-manual.pdf',
        claim: 'A copied page lists a different replacement.',
        page: 'T158 replacement. © 2025 PECO Inc. pecocontrolsystems.com',
      },
    ]);
    const result = await pipeline({ research, llm: new ResearchClassification(subject, 'availability') }).run(
      'guards',
      scope,
      text,
      'guards',
    );
    expect(result.answer?.spoken).toBe(NOTHING_QUOTABLE);
  });

  it('keeps manufacturer pages out of distributor inventory answers', async () => {
    const { subject, evidence } = lifecycle[1];
    const { research, prompt } = searchWith(evidence);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'availability') });
    const result = await p.run('inventory', scope, 'Do we have any Schneider Electric ATV312 drives still available in stock?', 'stock');
    expect(prompt()).toContain('Who distributes');
    expect(result.answer?.written).toContain(UNCONFIRMED_LINE);
    expect(result.answer?.written).not.toContain(evidence[0].claim);
  });

  it('keeps a request for a replacement procedure on the documentation route', () => {
    expect(productAskOf('Show me the installation instructions for replacing the sensor on an ATV312.')).toBe('documents');
  });

  it('uses manufacturer evidence for lifecycle when the maker also sells the product', async () => {
    const { text: question, subject, evidence } = lifecycle[1];
    const { research } = searchWith(evidence);
    const result = await research.look({ question, subject, needs: 'technical', ask: 'lifecycle', sellerDomain: 'se.com' });
    expect(result.findings.map((finding) => finding.tier)).toEqual(['manufacturer']);
  });

  it('answers lifecycle on a mixed question without claiming seller stock from the manufacturer', async () => {
    const { subject, evidence } = lifecycle[1];
    const stock = 'The ATV320 is in stock.';
    const { research } = searchWith([...evidence, { ...evidence[0], claim: stock }]);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'availability') });
    const result = await p.run('mixed', scope, 'Is the Schneider Electric ATV312 discontinued, and do we stock its replacement?', 'mixed');
    expect(result.answer?.written).toContain(evidence[0].claim);
    expect(result.answer?.written).toContain(UNCONFIRMED_LINE);
    expect(result.answer?.written).not.toContain(stock);
  });

  it('keeps the exact replacement ahead of installation details and answers it in the same turn', async () => {
    const { text, subject, evidence } = lifecycle[0];
    const important = 'Compatibility check: Use external relays if the existing thermostat switches line voltage to the fan.';
    const details = [
      { ...evidence[1], claim: important },
      ...Array.from({ length: 6 }, (_, index) => ({ ...evidence[1], claim: `Compatibility check ${index + 2}.` })),
    ];
    const status = 'Lifecycle: The T158 and T168 are discontinued.';
    const replacement = 'Recommended replacement: PECO specifies the T8168-1 for the T158 and T168.';
    const { research } = searchWith([...details, { ...evidence[0], claim: status }, { ...evidence[0], claim: replacement }]);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'technical', [{ intent: 'recommendation' }]) });
    const result = await p.run('lifecycle-priority', scope, text, 'exact-replacement');
    expect(result.outcome).toBe('answered');
    expect(result.answer?.spoken).toContain(status);
    expect(result.answer?.spoken).toContain(replacement);
    expect(result.answer?.spoken).toContain(important);
    expect(result.answer?.factualClaims).toHaveLength(4);
    expect(result.answer?.written).toContain(evidence[0].url);
    expect(result.answer?.written).toContain(evidence[1].url);
    expect(result.answer?.written).not.toContain('Compatibility check 3.');
    expect(result.answer?.written).not.toContain('Say the word');
  });

  it('still offers a separate application recommendation alongside a lifecycle answer', async () => {
    const { subject, evidence } = lifecycle[0];
    const { research } = searchWith(evidence);
    const p = pipeline({ research, llm: new ResearchClassification(subject, 'technical', [{ intent: 'recommendation' }]) });
    const result = await p.run(
      'application-follow-up',
      scope,
      'Are the PECO T158 and T168 discontinued? Also, what would you recommend for an unoccupied hotel room?',
      'second-question',
    );
    expect(result.outcome).toBe('partial');
    expect(result.answer?.written).toContain('what to lead with');
  });
});

describe('domain knowledge alongside analytics and charts', () => {
  it('switches from the exported account chart to the breaker comparison and back', async () => {
    const detail = { ...breakerEvidence[0], claim: 'A Class A GFCI has a nominal 5 mA trip threshold.' };
    const { research, request } = searchWith(breakerEvidence, [detail]);
    const p = pipeline({ llm: new ExportedBreakerClassification(), data: new ExportedAccountData(), research, tradeSearch: research });
    const session = 'exported-sequence';
    const chart = await p.run(session, scope, exportedSalesQuestion, 'chart');
    expect(chart).toMatchObject({ intent: 'period_sales', outcome: 'answered', resolvedCustomerName: '1ST GEN REALTY' });
    expect(chart.answer?.chart?.kind).toBe('line');

    const comparison = await p.run(session, scope, exportedBreakerQuestion, 'comparison');
    expect(comparison).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered', resolvedCustId: null, tool: null });
    expect(comparison.answer?.written).toContain(breakerEvidence[0].url);
    expect(comparison.answer?.written).not.toContain(detail.claim);
    const more = await p.run(session, scope, 'Tell me more.', 'details');
    expect(more).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered', resolvedCustId: null, tool: null });
    expect(request(1).input).toContain('Give a detailed technical comparison');
    expect(more.answer?.written).toContain(detail.claim);

    const nextChart = await p.run(session, scope, exportedSalesQuestion, 'account-again');
    expect(nextChart.tool).toBe(chart.tool);
    expect(nextChart.answer?.chart).toEqual(chart.answer?.chart);
  });

  it('keeps a resumed general breaker comparison as the topic for more', async () => {
    const detail = { ...breakerEvidence[0], claim: 'A Class A GFCI has a nominal 5 mA trip threshold.' };
    const { research, request } = searchWith(breakerEvidence, [detail]);
    const state = new ConversationStateStore();
    const p = pipeline({
      state,
      llm: new ExportedBreakerClassification(),
      data: new ExportedAccountData(),
      research,
      tradeSearch: research,
    });
    const session = 'exported-qualifier';
    await p.run(session, scope, exportedSalesQuestion, 'chart');
    const held = state.getOrCreate(session, scope);
    held.pendingClarification = {
      question: 'Do you mean breaker for 1ST GEN REALTY, or in general?',
      expecting: 'qualifier',
      candidates: ['breaker'],
      originalText: exportedBreakerQuestion,
    };
    state.save(held);

    const resumed = await p.run(session, scope, 'in general', 'general');
    expect(resumed).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered', resolvedCustId: null });
    expect(state.getOrCreate(session, scope).turnNotes?.at(-1)?.answeredQuestion).toBe(exportedBreakerQuestion);
    const more = await p.run(session, scope, 'Tell me more.', 'details');
    expect(more).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered', resolvedCustId: null, tool: null });
    expect(request(1).input).toContain('Give a detailed technical comparison');
    expect(more.answer?.written).toContain(detail.claim);
  });

  it('answers the exact GFCI and AFCI question as a sourced comparison of breaker types', async () => {
    const { research, read, prompt } = searchWith(breakerEvidence);
    const p = pipeline({ llm: new BreakerClassification(), research, tradeSearch: research });
    const result = await p.run('breaker-types', scope, breakerQuestion, 'difference');
    expect(result).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered', tool: null, resolvedCustId: null });
    expect(prompt()).toBe(breakerQuestion);
    expect(read).not.toHaveBeenCalled();
    for (const { claim, url } of breakerEvidence) {
      expect(result.answer?.written).toContain(claim);
      expect(result.answer?.written).toContain(url);
    }
  });

  it('uses trade research when the technical search only finds the combined-device caveat', async () => {
    const caveat = { ...breakerEvidence[1], claim: 'Important caveat: A dual-function breaker provides both protections.' };
    const { research, ask } = searchWith([caveat]);
    const trade = vi.fn(async () => ({
      text: 'A GFCI helps protect against shock. An AFCI helps protect against fire.',
      sources: [{ name: 'CPSC', url: 'https://www.cpsc.gov/s3fs-public/5133.pdf' }],
    }));
    const p = pipeline({
      llm: new ResearchClassification('GFCI breaker', 'technical'),
      research,
      tradeSearch: { look: (req) => research.look(req), explain: trade },
    });
    const answer = await p.run('missing-comparison-lead', scope, exportedBreakerQuestion, 'compare');
    expect(answer.outcome).toBe('answered');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(trade).toHaveBeenCalledTimes(1);
    expect(answer.answer?.written).toMatch(/shock[\s\S]+fire/);
    expect(answer.answer?.written).toContain('https://www.cpsc.gov/s3fs-public/5133.pdf');
  });

  it('keeps the default breaker comparison brief and fetches sourced specs on a follow-up', async () => {
    const caveat = { ...breakerEvidence[1], claim: 'A dual-function breaker provides both protections.' };
    const detail = { ...breakerEvidence[0], claim: 'The Class A GFCI uses a nominal 5 mA ground-fault threshold.' };
    const { research, request } = searchWith([...breakerEvidence, caveat], [detail]);
    const p = pipeline({ llm: new BreakerClassification(), research, tradeSearch: research });
    const brief = await p.run('breaker-more', scope, breakerQuestion, 'brief');
    expect(request().instructions).toContain('put the main practical difference first');
    expect(brief.answer?.written).toContain(caveat.claim);
    expect(brief.answer?.written).not.toContain(detail.claim);
    const more = await p.run('breaker-more', scope, 'Tell me more', 'details');
    expect(request(1).input).toContain(breakerQuestion);
    expect(request(1).input).toContain('Give a detailed technical comparison');
    expect(more).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered', tool: null, resolvedCustId: null });
    expect(more.answer?.written).toContain(detail.claim);
    expect(more.answer?.written).toContain(detail.url);
  });

  it('keeps a book-wide comparison follow-up out of product research', async () => {
    const comparison = 'Compare sales and margin across my accounts';
    const { research, ask } = searchWith(breakerEvidence);
    const state = new ConversationStateStore();
    const llm = new FakeLlmProvider();
    const classify = llm.classify.bind(llm);
    vi.spyOn(llm, 'classify').mockImplementation((request) =>
      classify(request.text === comparison ? { ...request, text: 'What are my biggest accounts?' } : request),
    );
    const p = pipeline({ llm, state, research, tradeSearch: research });
    const first = await p.run('book-comparison', scope, comparison, 'book');
    expect(first).toMatchObject({ intent: 'portfolio', outcome: 'answered', resolvedCustId: null });
    expect(state.getOrCreate('book-comparison', scope).turnNotes?.at(-1)).toMatchObject({ asked: comparison, answeredIntent: 'portfolio' });

    const more = await p.run('book-comparison', scope, 'Tell me more', 'more-book');
    expect(more.intent).not.toBe('industry_knowledge');
    expect(ask).not.toHaveBeenCalled();
  });

  it('gives an existing list priority over a comparison follow-up', async () => {
    const { research, ask } = searchWith(breakerEvidence);
    const state = new ConversationStateStore();
    const p = pipeline({ llm: new BreakerClassification(), state, research, tradeSearch: research });
    const session = 'comparison-with-held-list';
    const comparison = await p.run(session, scope, breakerQuestion, 'comparison');
    expect(comparison.outcome).toBe('answered');
    const held = state.getOrCreate(session, scope);
    held.pendingMore = { lines: ['The next account item from the list.'], noun: 'items' };
    state.save(held);

    const more = await p.run(session, scope, 'Tell me more', 'more-list');
    expect(more.answer?.written).toContain('The next account item from the list.');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('leaves bare pagination wording out of the comparison details path', async () => {
    const { research, ask } = searchWith(breakerEvidence);
    const p = pipeline({ llm: new BreakerClassification(), research, tradeSearch: research });
    await p.run('comparison-next', scope, breakerQuestion, 'comparison');
    await p.run('comparison-next', scope, 'Next', 'next');
    expect(ask.mock.calls.map(([, init]) => JSON.parse(init.body).input)).not.toContain(
      expect.stringContaining('Give a detailed technical comparison'),
    );
  });

  it('leaves a non-product trade comparison follow-up on its normal route', async () => {
    const question = 'What is the difference between a forecast and a budget?';
    const { research, ask } = searchWith(breakerEvidence);
    const llm = new FakeLlmProvider();
    const classify = llm.classify.bind(llm);
    vi.spyOn(llm, 'classify').mockImplementation(async (request) => {
      const read = await classify(request);
      return request.text === question ? { ...read, intent: 'industry_knowledge', informationSource: 'web' } : read;
    });
    const p = pipeline({ llm, research, tradeSearch: research });
    const first = await p.run('non-product-comparison', scope, question, 'comparison');
    expect(first).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered' });
    await p.run('non-product-comparison', scope, 'Tell me more', 'more');
    expect(ask.mock.calls.map(([, init]) => JSON.parse(init.body).input)).not.toContain(
      expect.stringContaining('Give a detailed technical comparison'),
    );
  });

  it('keeps the account qualifier for selling advice phrased as a comparison', async () => {
    const { research, ask } = searchWith(breakerEvidence);
    const p = pipeline({ llm: new BreakerClassification(), research, tradeSearch: research });
    const session = 'comparison-selling-advice';
    const account = await p.run(session, scope, 'How is Williams Collective doing?', 'account');
    expect(account.resolvedCustomerName).toBe('Williams Collective');
    const result = await p.run(session, scope, breakerSalesQuestion, 'sales-advice');
    expect(result.outcome, result.spans.map((span) => span.detail).join('\n')).toBe('clarify');
    expect(result.clarificationQuestion).toMatch(/for Williams Collective, or in general\?/i);
    expect(ask).not.toHaveBeenCalled();
  });

  it('clears an unrelated chart after the explanation and regenerates the same account series when requested', async () => {
    const { research } = searchWith(breakerEvidence);
    const p = pipeline({ llm: new BreakerClassification(), research, tradeSearch: research });
    const sales = 'Show monthly sales for Williams Collective';
    const first = await p.run('chart-switch', scope, sales, 'sales');
    expect(first).toMatchObject({ intent: 'period_sales', outcome: 'answered', resolvedCustomerName: 'Williams Collective' });
    expect(first.answer?.availableChart).toMatchObject({ kind: 'line', points: expect.any(Array) });
    expect(first.answer?.availableChart?.points).toHaveLength(12);

    const explanation = await p.run('chart-switch', scope, breakerQuestion, 'ground-fault');
    expect(explanation).toMatchObject({ intent: 'industry_knowledge', outcome: 'answered', tool: null, resolvedCustId: null });
    expect(explanation.answer?.availableChart).toBeUndefined();
    const unavailable = await p.run('chart-switch', scope, 'Visualize that for me', 'no-chart');
    expect(unavailable).toMatchObject({ outcome: 'unsupported', tool: null });
    expect(unavailable.answer?.written).toBe(NO_CHART);

    const again = await p.run('chart-switch', scope, `${sales} as a chart`, 'sales-chart');
    expect(again.tool).toBe(first.tool);
    expect(again.answer?.chart).toEqual(first.answer?.availableChart);
  });
});
