import { describe, expect, it, vi } from 'vitest';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { LOOKBACK_DAYS, reusable, sameQuestion, sameSubject } from '../src/research/research-store';
import type { RememberedFinding, ResearchStore } from '../src/research/research-store';
import { RememberedResearchProvider } from '../src/research/remembered-research.provider';
import type { ResearchProvider, ResearchRequest, ResearchResult } from '../src/research/research.provider';

const NOW = new Date('2026-09-14T12:00:00.000Z');
// a server started long before anything here was found, so the build stamp takes nothing away from these cases
const LONG_AGO = new Date(0);

function finding(tier: SourceTier, fetchedAt = NOW.toISOString(), url = `https://${tier}.example.com/page`): ResearchFinding {
  return {
    claim: 'A VIVE hub commissions in under an hour.',
    tier,
    sourceName: 'Lutron',
    url,
    publishedAt: null,
    fetchedAt,
  };
}

function held(question: string, f = finding('manufacturer')): RememberedFinding {
  return { finding: f, question };
}

function store(rows: RememberedFinding[]): ResearchStore {
  return { recent: async () => rows };
}

function web(result: Partial<ResearchResult> = {}): ResearchProvider & { calls: ResearchRequest[] } {
  const calls: ResearchRequest[] = [];
  return {
    calls,
    explain: async () => null,
    look: async (req: ResearchRequest) => {
      calls.push(req);
      return { findings: [finding('manufacturer', NOW.toISOString(), 'https://web.example.com/fresh')], message: null, ...result };
    },
  };
}

function ask(over: Partial<ResearchRequest> = {}): ResearchRequest {
  return { question: 'installation time for a VIVE system', subject: 'VIVE system', needs: 'technical', site: null, ...over };
}

describe('the same question is not searched for twice', () => {
  it('reads the same question back through the words around it', () => {
    expect(sameQuestion('installation time for a VIVE system', 'installation time for a VIVE system', 'VIVE system')).toBe(true);
    expect(sameQuestion('what is the installation time for a VIVE system', 'installation time for a VIVE system', 'VIVE system')).toBe(
      true,
    );
  });

  it('does not call two different questions about one subject the same question', () => {
    // the whole risk of serving a held finding is answering this question with the last one's answer
    expect(sameQuestion('what does a VIVE system cost', 'installation time for a VIVE system', 'VIVE system')).toBe(false);
    expect(sameQuestion('who runs Lutron', 'does Lutron make an energy management system', 'Lutron')).toBe(false);
  });

  it('misses a paraphrase sharing no words, which costs a search and never an answer', () => {
    // no word matcher can tell this from the cost question above, so it is refused, with no guess
    expect(sameQuestion('how long does a VIVE system take to install', 'installation time for a VIVE system', 'VIVE system')).toBe(false);
  });

  it('treats the plain ask about a subject as one question however it was worded', () => {
    expect(sameQuestion('tell me about Lutron', 'what is Lutron', 'Lutron')).toBe(true);
    expect(sameQuestion('', 'installation time for a VIVE system', 'VIVE system')).toBe(false);
  });

  it('ignores the words of the subject itself, so a long subject cannot make two questions look alike', () => {
    const subject = 'Lutron Vive wireless lighting control system';
    expect(
      sameQuestion(
        'what does the Lutron Vive wireless lighting control system cost',
        'installation time for the Lutron Vive wireless lighting control system',
        subject,
      ),
    ).toBe(false);
  });

  it('serves a held finding instead of going back to the web', async () => {
    const outside = web();
    const p = new RememberedResearchProvider(store([held('installation time for a VIVE system')]), outside, () => NOW, LONG_AGO);
    const out = await p.look(ask());
    expect(out.findings).toHaveLength(1);
    expect(outside.calls).toHaveLength(0);
  });

  it('does not reuse a potentially unrelated sweep for a focused question', async () => {
    const outside = web();
    const p = new RememberedResearchProvider(store([held('installation time for a VIVE system')]), outside, () => NOW, LONG_AGO);
    await p.look({ ...ask(), focused: true });
    expect(outside.calls).toHaveLength(1);
  });

  it('says a served answer came from what was already held, so the same rows are not written again', async () => {
    const p = new RememberedResearchProvider(store([held('installation time for a VIVE system')]), web(), () => NOW, LONG_AGO);
    expect((await p.look(ask())).reused).toBe(true);
  });

  it('goes to the web when what is held answers a different question', async () => {
    const outside = web();
    const p = new RememberedResearchProvider(store([held('what does a VIVE system cost')]), outside, () => NOW, LONG_AGO);
    const out = await p.look(ask());
    expect(outside.calls).toHaveLength(1);
    expect(out.reused).toBeFalsy();
  });

  it('goes to the web for what an earlier build found, however fresh its tier says it still is', async () => {
    const outside = web();
    const started = new Date(NOW.getTime() - 3_600_000);
    const before = finding('manufacturer', new Date(started.getTime() - 60_000).toISOString());
    const recent = vi.fn(async (_subject: string, _since: Date): Promise<RememberedFinding[]> => [
      held('installation time for a VIVE system', before),
    ]);
    const p = new RememberedResearchProvider({ recent }, outside, () => NOW, started);
    const out = await p.look(ask());
    expect(outside.calls).toHaveLength(1);
    expect(out.reused).toBeFalsy();
    // and the read itself asks for nothing older than the server
    expect(recent.mock.calls[0][1].getTime()).toBe(started.getTime());
  });

  it('serves what this build found', async () => {
    const outside = web();
    const started = new Date(NOW.getTime() - 3_600_000);
    const after = finding('manufacturer', new Date(started.getTime() + 60_000).toISOString());
    const p = new RememberedResearchProvider(store([held('installation time for a VIVE system', after)]), outside, () => NOW, started);
    const out = await p.look(ask());
    expect(outside.calls).toHaveLength(0);
    expect(out.reused).toBe(true);
  });

  it('goes to the web when the held finding is older than its tier allows', async () => {
    const old = finding('informal', new Date(NOW.getTime() - 30 * 86_400_000).toISOString());
    const outside = web();
    const p = new RememberedResearchProvider(store([held('installation time for a VIVE system', old)]), outside, () => NOW, LONG_AGO);
    await p.look(ask());
    expect(outside.calls).toHaveLength(1);
  });

  it('keeps a manufacturer finding for its ninety days', () => {
    const f = finding('manufacturer', new Date(NOW.getTime() - 80 * 86_400_000).toISOString());
    expect(
      reusable([held('installation time for a VIVE system', f)], 'installation time for a VIVE system', 'VIVE system', NOW),
    ).toHaveLength(1);
  });

  it('reads back every claim a page gave, each once', () => {
    const one = finding('manufacturer', NOW.toISOString(), 'https://lutron.example.com/vive');
    const two = { ...finding('manufacturer', NOW.toISOString(), 'https://lutron.example.com/vive'), claim: 'and it is wireless' };
    const out = reusable(
      [
        held('installation time for a VIVE system', one),
        held('installation time for a VIVE system', two),
        held('installation time for a VIVE system', one),
      ],
      'installation time for a VIVE system',
      'VIVE system',
      NOW,
    );
    expect(out.map((f) => f.claim)).toEqual([one.claim, 'and it is wireless']);
  });

  it('reads a comparison held as ten claims from two pages back whole', () => {
    const page = (url: string, n: number) => ({ ...finding('manufacturer', NOW.toISOString(), url), claim: `claim ${n} from ${url}` });
    const rows = Array.from({ length: 10 }, (_, n) =>
      held('compare THHN and XHHW-2', page(n < 5 ? 'https://maker.example.com/thhn' : 'https://maker.example.com/xhhw', n)),
    );
    expect(reusable(rows, 'compare THHN and XHHW-2', 'THHN and XHHW-2', NOW)).toHaveLength(10);
  });

  it('reads only the newest search of a page searched twice', () => {
    const earlier = new Date(NOW.getTime() - 86_400_000).toISOString();
    const old = { ...finding('manufacturer', earlier, 'https://lutron.example.com/vive'), claim: 'what the page said before' };
    const fresh = finding('manufacturer', NOW.toISOString(), 'https://lutron.example.com/vive');
    const out = reusable(
      [held('installation time for a VIVE system', fresh), held('installation time for a VIVE system', old)],
      'installation time for a VIVE system',
      'VIVE system',
      NOW,
    );
    expect(out.map((f) => f.claim)).toEqual([fresh.claim]);
  });

  it('answers from the web when the store cannot be read, rather than failing the question', async () => {
    const outside = web();
    const broken: ResearchStore = {
      recent: async () => {
        throw new Error('pool is down');
      },
    };
    const p = new RememberedResearchProvider(broken, outside, () => NOW, LONG_AGO);
    const out = await p.look(ask());
    expect(outside.calls).toHaveLength(1);
    expect(out.findings).toHaveLength(1);
  });

  it('never looks further back than the longest any tier stays fresh', async () => {
    const recent = vi.fn(async (_subject: string, _since: Date): Promise<RememberedFinding[]> => []);
    const p = new RememberedResearchProvider({ recent }, web(), () => NOW, LONG_AGO);
    await p.look(ask());
    const since = recent.mock.calls[0][1];
    expect(Math.round((NOW.getTime() - since.getTime()) / 86_400_000)).toBe(LOOKBACK_DAYS);
  });
});

// the same subject is often held written two ways, so an exact key misses it
describe('the subject is the same thing however the model worded it', () => {
  it('serves what is held under a shorter subject', () => {
    // "Hoffman enclosure" held answers "Hoffman enclosure warranty" without searching again
    expect(sameSubject('Hoffman enclosure warranty', 'Hoffman enclosure')).toBe(true);
    expect(sameSubject('Vive system', 'Lutron Vive system')).toBe(true);
  });

  it('is not fooled by two subjects that merely share a word', () => {
    expect(sameSubject('Lutron', 'Acuity')).toBe(false);
    expect(sameSubject('Square D breaker', 'Hoffman enclosure')).toBe(false);
  });

  it('leaves the question as the thing that actually decides', () => {
    const rows = [{ ...held('do we carry Lutron'), subject: 'Lutron product line distribution' }];
    // the same company, a different question, so nothing held about the distributor's supply answers what a maker makes
    expect(reusable(rows, 'do Lutron make an energy management system', 'Lutron', NOW)).toHaveLength(0);
  });

  it('serves a held answer when the subject and the question both match', () => {
    const rows = [{ ...held('why is the warranty on a Hoffman enclosure'), subject: 'Hoffman enclosure' }];
    expect(reusable(rows, 'what is the warranty on a Hoffman enclosure', 'Hoffman enclosure warranty', NOW)).toHaveLength(1);
  });

  it('does not serve one subject for a different one, whatever the question', () => {
    const rows = [{ ...held('what is the warranty on a Hoffman enclosure'), subject: 'Hoffman enclosure' }];
    expect(reusable(rows, 'what is the warranty on a Square D breaker', 'Square D breaker', NOW)).toHaveLength(0);
  });
});
