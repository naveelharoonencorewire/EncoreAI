import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NARROW_TO_SITE, RESEARCH_OFF, looksLikeSiteReply, webLookupQuestion } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { NoResearchProvider } from '../src/research/research.provider';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';
import type { FindingRow, ResearchFindingsWriter } from '../src/research/research-findings.writer';
import { pipeline as buildPipeline } from './support/pipeline';

// a stand-in for the fetcher that does not exist, so the seam either side of it can be proven before it does
class StubResearchProvider implements ResearchProvider {
  readonly seen: ResearchRequest[] = [];

  constructor(private readonly findings: ResearchFinding[]) {}

  async look(req: ResearchRequest): Promise<ResearchResult> {
    this.seen.push(req);
    return { findings: this.findings, message: null };
  }

  async explain(): Promise<null> {
    return null;
  }
}

class RecordingWriter implements ResearchFindingsWriter {
  readonly rows: FindingRow[] = [];

  record(row: FindingRow): void {
    this.rows.push(row);
  }
}

function manufacturerFinding(): ResearchFinding {
  return {
    claim: 'The 3PT breaker is rated 65 kA at 480 volts',
    tier: 'manufacturer',
    sourceName: 'Square D product data',
    url: 'https://www.se.com/datasheet',
    publishedAt: '2026-06-01T00:00:00.000Z',
    // the pipeline reads the wall clock, so a pinned date would make this expire ninety days after it is written
    fetchedAt: new Date().toISOString(),
  };
}

function pipeline(research?: ResearchProvider, writer?: RecordingWriter): PipelineService {
  return buildPipeline({ research: research ?? new NoResearchProvider(), findings: writer ?? new RecordingWriter() });
}

const dana = scopeFromToken('dana');

describe('a question their own data cannot answer reaches research', () => {
  it('routes rather than refusing, and says nothing is switched on rather than pretending it looked', async () => {
    const p = pipeline();
    const session = randomUUID();
    const first = await p.run(session, dana, 'what is going on at Alliance Machine', 'c1');
    expect(first.clarificationQuestion).toBe(webLookupQuestion('Alliance Machine'));
    const r = await p.run(session, dana, 'yes', 'c1b');
    expect(r.intent).toBe('research');
    expect(r.outcome).toBe('not_found');
    expect(r.answer?.spoken).toBe(RESEARCH_OFF);
    // a refusal here describes a narrower product than the one asked for
    expect(r.answer?.spoken).not.toContain('I can only help with your accounts');
  });

  it('does not touch their figures on the way, so no account is resolved and no tool runs', async () => {
    const r = await pipeline().run(randomUUID(), dana, 'any news about Alliance Machine', 'c2');
    expect(r.tool).toBeNull();
    expect(r.resolvedCustId).toBeNull();
  });

  it('passes the subject and what kind of claim is wanted to the provider', async () => {
    const stub = new StubResearchProvider([]);
    await pipeline(stub).run(randomUUID(), dana, 'what is the interrupting rating on that breaker at Acme Controls', 'c3');
    expect(stub.seen).toHaveLength(1);
    expect(stub.seen[0].needs).toBe('technical');
    expect(stub.seen[0].subject).toBe('Acme Controls');
  });

  it('serves an attributed claim and files what it read', async () => {
    const writer = new RecordingWriter();
    const r = await pipeline(new StubResearchProvider([manufacturerFinding()]), writer).run(
      randomUUID(),
      dana,
      'what is the interrupting rating at Acme Controls',
      'c4',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.spoken).toContain('65 kA');
    // never spoken, since a rep who is driving cannot use a URL
    expect(r.answer?.spoken).not.toContain('https://');
    expect(r.answer?.written).toContain('https://www.se.com/datasheet');
    expect(writer.rows).toHaveLength(1);
    expect(writer.rows[0].subject).toBe('Acme Controls');
    expect(writer.rows[0].correlationId).toBe('c4');
  });

  it('keeps the two grounding regimes apart, so a research answer never claims their own data', async () => {
    const r = await pipeline(new StubResearchProvider([manufacturerFinding()])).run(
      randomUUID(),
      dana,
      'what is the interrupting rating at Acme Controls',
      'c5',
    );
    expect(r.answer?.framing?.basis).toEqual(['published sources, named above']);
    // a source not written here is never a figure that can be traced, so confidence can never be high
    expect(r.answer?.framing?.confidence).not.toBe('high');
  });
});

describe('a group is not a site', () => {
  // the typed path must not demand the site any more than the spoken one does
  it('answers for the company and offers to narrow, rather than asking first', async () => {
    const stub = new StubResearchProvider([
      {
        claim: 'Ford is run by Jim Farley.',
        tier: 'trade_press',
        sourceName: 'Trade press',
        url: 'https://example.com/who',
        publishedAt: null,
        fetchedAt: new Date().toISOString(),
      },
    ]);
    const p = pipeline(stub);
    const session = randomUUID();
    const asked = await p.run(session, dana, 'who works at Ford Motor Company', 'c6');
    expect(asked.clarificationQuestion).toBe(webLookupQuestion('Ford Motor Company'));
    expect(stub.seen).toHaveLength(0);
    const r = await p.run(session, dana, 'yes', 'c6b');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.spoken).toContain(NARROW_TO_SITE);
    expect(stub.seen).toHaveLength(1);
    expect(stub.seen[0].site).toBeNull();
  });

  it('narrows the same question when the site arrives in a second turn', async () => {
    const stub = new StubResearchProvider([]);
    const p = pipeline(stub);
    const session = randomUUID();
    await p.run(session, dana, 'who works at Ford Motor Company', 'c7');
    await p.run(session, dana, 'yes', 'c7b');
    const second = await p.run(session, dana, 'the Dearborn plant', 'c8');
    expect(second.outcome).not.toBe('clarify');
    // the company is answered first and the site narrows it, so something is looked up before the site arrives
    expect(stub.seen).toHaveLength(2);
    expect(stub.seen[0].site).toBeNull();
    expect(stub.seen[1].needs).toBe('people');
    expect(stub.seen[1].site).toBe('Dearborn');
    // the question being answered is the one first asked, not the fragment that supplied the site
    expect(stub.seen[1].subject).toBe('Ford Motor Company');
  });

  // the slot stays open after an answer, so a fresh question must not be swallowed as a place name
  it('does not read the next question as a site', async () => {
    const stub = new StubResearchProvider([]);
    const p = pipeline(stub);
    const session = randomUUID();
    await p.run(session, dana, 'who works at Ford Motor Company', 'c7');
    await p.run(session, dana, 'yes', 'c7b');
    const second = await p.run(session, dana, 'what were their sales last year', 'c8');
    expect(second.tool).not.toBe(undefined);
    expect(stub.seen).toHaveLength(1);
  });

  it('does not ask for the site when the rep already named it', async () => {
    const stub = new StubResearchProvider([]);
    const p = pipeline(stub);
    const session = randomUUID();
    const asked = await p.run(session, dana, 'who works at the Dearborn plant for Ford Motor Company', 'c9');
    expect(asked.clarificationQuestion).toBe(webLookupQuestion('Ford Motor Company'));
    const r = await p.run(session, dana, 'yes', 'c9b');
    expect(r.outcome).not.toBe('clarify');
    expect(stub.seen[0].site).toBe('Dearborn');
  });
});

describe('what research must not swallow', () => {
  it('leaves their own figures alone', async () => {
    const stub = new StubResearchProvider([]);
    const r = await pipeline(stub).run(randomUUID(), dana, 'what are the annual sales for Williams Collective', 'c10');
    expect(r.intent).not.toBe('research');
    expect(stub.seen).toHaveLength(0);
  });

  it('still refuses what has nothing to do with selling', async () => {
    const stub = new StubResearchProvider([]);
    const r = await pipeline(stub).run(randomUUID(), dana, 'what is the weather tomorrow', 'c11');
    expect(r.intent).toBe('unsupported_request');
    expect(stub.seen).toHaveLength(0);
  });
});

// siteFromReply strips stopwords and returns whatever is left, so it needs a guard on what it is even shown
describe('telling a place name from a fresh question', () => {
  it('takes a short place name', () => {
    expect(looksLikeSiteReply('the Dearborn plant')).toBe(true);
    expect(looksLikeSiteReply('Oshkosh, Wisconsin')).toBe(true);
    expect(looksLikeSiteReply('Fond du Lac')).toBe(true);
  });

  it('refuses anything that reads as a question', () => {
    expect(looksLikeSiteReply('what were their sales last year')).toBe(false);
    expect(looksLikeSiteReply('how many orders')).toBe(false);
    expect(looksLikeSiteReply('brief me on Hatco')).toBe(false);
    expect(looksLikeSiteReply('who is their CEO')).toBe(false);
  });

  it('refuses anything too long to be a place', () => {
    expect(looksLikeSiteReply('the one in Wisconsin near the lake by the highway')).toBe(false);
    expect(looksLikeSiteReply('')).toBe(false);
  });

  // a place whose name contains one of those words is still a place, which is why the match is on whole words
  it('does not reject a place for containing a question word inside it', () => {
    expect(looksLikeSiteReply('Whatcom County')).toBe(true);
    expect(looksLikeSiteReply('Priceville')).toBe(true);
    expect(looksLikeSiteReply('Howell')).toBe(true);
  });
});
