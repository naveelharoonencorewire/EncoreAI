import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { comparedProducts, correctedNeeds, productAskOf } from '@nudge/shared';
import type { Classification, ResearchFinding } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { comparesKinds, findingsFrom, searchPrompt } from '../src/research/web-search';
import { researchAnswer } from '../src/research/research-answer';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';
import type { FindingRow, ResearchFindingsWriter } from '../src/research/research-findings.writer';
import { pipeline as buildPipeline } from './support/pipeline';

// four product questions, two of which follow a lookup and must not be refused or asked which customer

const dana = scopeFromToken('dana');

function finding(claim: string, url: string, sourceName = 'Siemens QP installation instructions'): ResearchFinding {
  return { claim, tier: 'manufacturer', sourceName, url, publishedAt: null, fetchedAt: new Date().toISOString() };
}

class StubSearch implements ResearchProvider {
  readonly seen: ResearchRequest[] = [];
  async look(req: ResearchRequest): Promise<ResearchResult> {
    this.seen.push(req);
    return {
      findings: [
        finding(
          'The Siemens QP breaker installation instructions cover mounting and wire sizes',
          'https://assets.siemens.com/qp-install.pdf',
        ),
        finding('Torque the line terminal to the value on the breaker label', 'https://assets.siemens.com/qp-install.pdf'),
      ],
      message: null,
    };
  }
  async explain(): Promise<null> {
    return null;
  }
}

class Writer implements ResearchFindingsWriter {
  record(_row: FindingRow): void {}
}

// the model can read the first as research and the two follow-ups as off topic and as a product group question
class AsLive extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const t = req.text;
    if (/Q120/.test(t))
      return { ...c, intent: 'research', researchSubject: 'Siemens Q120', researchNeeds: 'technical', requiresClarification: false };
    if (/installation/i.test(t)) return { ...c, intent: 'unsupported_request', requiresClarification: false };
    if (/family/i.test(t))
      return {
        ...c,
        intent: 'product_groups',
        requiresClarification: true,
        clarificationQuestion: 'Which customer would you like?',
        entities: { ...c.entities, customerName: null },
      };
    return c;
  }
}

function pipeline(search: StubSearch): PipelineService {
  const llm = new AsLive();
  return buildPipeline({ llm, research: search, findings: new Writer() });
}

describe('what a product question wants back', () => {
  it('reads documents, a family and a comparison from the words', () => {
    expect(productAskOf('Show me installation instructions.')).toBe('documents');
    expect(productAskOf('can you find the datasheet')).toBe('documents');
    expect(productAskOf('What are the lead products in this product family?')).toBe('family');
    expect(productAskOf('Compare Lutron Vive vs Wattstopper.')).toBe('comparison');
    expect(productAskOf('What is Siemens Q120?')).toBeNull();
  });

  it('names both sides of a comparison however it is put', () => {
    expect(comparedProducts('Compare Lutron Vive vs Wattstopper.')).toEqual(['Lutron Vive', 'Wattstopper']);
    expect(comparedProducts("what's the difference between CompactLogix and ControlLogix")).toEqual(['CompactLogix', 'ControlLogix']);
    expect(comparedProducts('compare the PowerFlex 525 with the PowerFlex 755')).toEqual(['PowerFlex 525', 'PowerFlex 755']);
    expect(
      comparedProducts(
        'For an electrical distributor sales rep, compare THHN THWN-2 and XHHW-2 conductors. Explain insulation, wet-location suitability, and one practical application for each.',
      )?.[1],
    ).toBe('XHHW-2 conductors');
  });

  it('turns a company sweep into a product ask when the words want a manual', () => {
    expect(correctedNeeds('background', 'Siemens QP installation manual')).toBe('technical');
  });
});

describe('the search is told what shape to come back in', () => {
  it('asks for the documents themselves, linked', () => {
    expect(searchPrompt('Siemens Q120', 'technical', null, 'Siemens', 'Show me installation instructions.', 'documents')).toContain(
      'installation instructions or manual',
    );
  });

  it('asks for the family and its lead products', () => {
    expect(
      searchPrompt('Siemens Q120', 'technical', null, 'Siemens', 'What are the lead products in this product family?', 'family'),
    ).toContain('lead products');
  });

  it('asks for both sides point by point', () => {
    const p = searchPrompt('Lutron Vive', 'technical', null, null, 'Compare Lutron Vive vs Wattstopper.', 'comparison');
    expect(p).toContain('Compare "Lutron Vive" and "Wattstopper"');
    expect(p).toContain('one short line about each product');
    expect(p).toContain('at most four short lines');
  });
});

describe('the answer is laid out as what was asked for', () => {
  it('heads a comparison with both products and keeps a line for each side', () => {
    const findings = [
      finding('Radio: Lutron Vive runs on 434 MHz', 'https://assets.lutron.com/vive.pdf', 'Vive hub'),
      finding('Radio: Wattstopper wireless DLM runs on 2.4 GHz', 'https://legrand.us/dlm.pdf', 'DLM'),
      finding('Range: Lutron Vive reaches 71 ft from the hub', 'https://assets.lutron.com/vive.pdf', 'Vive hub'),
    ];
    const a = researchAnswer({
      subject: 'Lutron Vive',
      needs: 'technical',
      findings,
      now: new Date(),
      question: 'Compare Lutron Vive vs Wattstopper.',
      ask: 'comparison',
    });
    expect(a.written).toContain('## Lutron Vive compared with Wattstopper');
    expect(a.factualClaims).toHaveLength(3);
  });

  it('lists a document by its own title so the link says what it opens', () => {
    const a = researchAnswer({
      subject: 'Siemens Q120',
      needs: 'technical',
      findings: [finding('The QP installation instructions cover mounting', 'https://assets.siemens.com/qp-install.pdf')],
      now: new Date(),
      ask: 'documents',
    });
    expect(a.written).toContain('## Siemens Q120: installation and documentation');
    expect(a.written).toContain('- Siemens QP installation instructions: https://assets.siemens.com/qp-install.pdf');
  });
});

describe('a follow-up about the product just looked up', () => {
  it('answers the installation instructions for it rather than refusing them as off topic', async () => {
    const search = new StubSearch();
    const p = pipeline(search);
    const session = randomUUID();
    await p.run(session, dana, 'What is Siemens Q120?', 'c1');
    const r = await p.run(session, dana, 'Show me installation instructions.', 'c2');
    expect(r.intent).toBe('research');
    expect(r.outcome).toBe('answered');
    expect(search.seen[1]).toMatchObject({ subject: 'Siemens Q120', ask: 'documents', needs: 'technical' });
    expect(r.answer?.written).toContain('installation and documentation');
  });

  it('answers the lead products of its family rather than asking which customer', async () => {
    const search = new StubSearch();
    const p = pipeline(search);
    const session = randomUUID();
    await p.run(session, dana, 'What is Siemens Q120?', 'c1');
    const r = await p.run(session, dana, 'What are the lead products in this product family?', 'c2');
    expect(r.outcome).toBe('answered');
    expect(search.seen[1]).toMatchObject({ subject: 'Siemens Q120', ask: 'family' });
  });

  it('leaves the refusal alone when no product was looked up', async () => {
    const r = await pipeline(new StubSearch()).run(randomUUID(), dana, 'Show me installation instructions.', 'c1');
    expect(r.intent).not.toBe('research');
  });
});

describe('two kinds of product compared, rather than two products', () => {
  const Q = 'What is the difference between a GFCI and an AFCI breaker?';

  it('tells two kinds from two makers or two models', () => {
    expect(comparesKinds(comparedProducts(Q) as [string, string])).toBe(true);
    expect(comparesKinds(['Siemens contactor', 'ABB contactor'])).toBe(false);
    expect(comparesKinds(['QO120', 'QO220'])).toBe(false);
  });

  it('asks for the main difference and reserves technical details for a request', () => {
    const prompt = searchPrompt('GFCI breaker', 'technical', null, null, Q, 'comparison');
    expect(prompt).toContain('as kinds of product');
    expect(prompt).toContain('A source that explains both kinds can support both points');
    expect(prompt).toContain('Lead with a Main difference line');
    expect(prompt).toContain('Leave trip ranges, standards lists, markings and testing details for a follow-up');
    expect(prompt).not.toContain("each cited to that product's own documentation");
    const detail = searchPrompt(
      'GFCI breaker',
      'technical',
      null,
      null,
      `${Q} Include the trip thresholds and listing standards.`,
      'comparison',
    );
    expect(detail).toContain('Give the technical details requested');
    expect(detail).toContain('say both in one sentence and which is which');
  });

  it('puts the difference and caveat before specs and preserves their sources', () => {
    const spec = finding('Listing standards: A Class A GFCI is rated under UL 943.', 'https://www.se.com/listing');
    const main = finding(
      'Main difference: A GFCI reduces electric shock risk and an AFCI reduces fire risk.',
      'https://www.cpsc.gov/5133.pdf',
    );
    const caveat = finding('Important caveat: A dual-function breaker provides both protections.', 'https://www.se.com/dual-function');
    const input = {
      subject: 'GFCI breaker',
      needs: 'technical',
      ask: 'comparison',
      now: new Date(),
      findings: [spec, caveat, main],
    } as const;
    const brief = researchAnswer({ ...input, question: Q });
    expect(brief.factualClaims).toHaveLength(2);
    expect(brief.factualClaims[0]).toContain('A GFCI reduces electric shock risk and an AFCI reduces fire risk.');
    expect(brief.written).toContain(caveat.claim);
    expect(brief.written).toContain(main.url);
    expect(brief.written).toContain(caveat.url);
    expect(brief.written).not.toContain(spec.claim);
    const detailed = researchAnswer({ ...input, question: `${Q} Include the listing standards.` });
    expect(detailed.written).toContain(spec.claim);
    expect(detailed.written).toContain(spec.url);
  });

  it('renders a short comparison when cited findings arrive as table fragments and unlabeled specs', () => {
    const question = 'What is the difference between a GFCI breaker and an AFCI breaker?';
    const rows = [
      ['| | Listing standards: UL 943 covers Class A GFCI protection.', 'https://www.se.com/standards'],
      [
        '| Protection purpose: A GFCI breaker protects people against electric shock; its Class A level is 5 mA.',
        'https://www.cpsc.gov/s3fs-public/099_0.pdf',
      ],
      [
        '| Protection purpose: An AFCI breaker reduces electrical fire risk; it detects parallel arcs.',
        'https://www.cpsc.gov/s3fs-public/5133.pdf',
      ],
      [
        '| Combined product: A dual-function breaker provides both protections; it is listed to UL 943 and UL 1699.',
        'https://www.se.com/both',
      ],
    ];
    let text = '| Comparison point | GFCI breaker | AFCI breaker |\n|---|---|---|\n';
    const citations = rows.map(([row, url]) => {
      text += `${row}\n`;
      return { url, type: 'url_citation', start_index: text.length, end_index: text.length };
    });
    const now = new Date();
    const findings = findingsFrom(text, citations, now.toISOString(), ['se.com']);
    const input = { subject: 'GFCI breaker', needs: 'technical', ask: 'comparison', now, findings } as const;
    const brief = researchAnswer({ ...input, question });
    expect(brief.factualClaims).toHaveLength(3);
    expect(brief.written).toMatch(/electric shock[\s\S]+electrical fire risk[\s\S]+dual-function breaker/);
    expect(brief.written).not.toMatch(/UL 943|5 mA|parallel arcs|\||Comparison point/);
    expect(brief.written).toContain('https://www.se.com/both');
    const detailed = researchAnswer({ ...input, question: `${question} Include the listing standards.` });
    expect(detailed.written).toContain('UL 943');
    expect(detailed.written).not.toMatch(/\||Comparison point/);
  });

  it('still compares two named products on their own documentation', () => {
    const prompt = searchPrompt('Siemens 3RT2026', 'technical', null, null, 'Compare the Siemens 3RT2026 and the ABB AF26.', 'comparison');
    expect(prompt).toContain("each cited to that product's own documentation");
  });
});
