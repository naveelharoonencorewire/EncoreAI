import { describe, it, expect } from 'vitest';
import { TRADE_FORM_MARKER } from '@nudge/shared';
import type { SourceLink } from '@nudge/shared';
import { canonical, checkTradeFigures, figuresIn, pageHolds, TradeFigureMonitor } from '../src/common/trade-figures.monitor';
import type { PageRead, PageReader } from '../src/common/trade-figures.monitor';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { CacheService } from '../src/cache/cache.service';
import { HealthController } from '../src/common/health.controller';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { ResearchProvider, TradeSearchResult } from '../src/research/research.provider';

const LED_Q = 'what is the typical payback on upgrading to LED high bays in a warehouse';
const LED_ANSWER = [
  'A reasonable planning range is **3-5 years simple payback**. DOE reported typical savings of **53% before controls**. (energy.gov)',
  'Long hours, older 400-watt fixtures and rebates can bring it to roughly 1 to 3 years. (energystar.gov)',
  'Ask them: "Are your fixtures over 10 years old?"',
].join('\n\n');

const pages =
  (byUrl: Record<string, PageRead>): PageReader =>
  async (url) =>
    byUrl[url] ?? { failed: 'refused' };
const text = (t: string): PageRead => ({ text: canonical(t) });
const src = (...urls: string[]): SourceLink[] => urls.map((url) => ({ name: url, url }));

describe('the figures a trade answer carries', () => {
  it('finds money, percents and quantities with units, in one spelling', () => {
    expect(figuresIn(LED_ANSWER, LED_Q)).toEqual(['3-5 year', '53%', '400 w', '1-3 year']);
  });

  it('leaves out what the question already carried and the standard ratings any page states', () => {
    const q = 'A customer needs a VFD for a 25 hp, 460 V three-phase centrifugal pump';
    const a = 'Size it for 25 hp at 460 V, with a 4-20 mA signal at 60 Hz, and the family runs to 350 hp.';
    expect(figuresIn(a, q)).toEqual(['350 hp']);
  });

  it('keeps a figure whose number the question carried with another unit', () => {
    expect(figuresIn('Expect a 25% saving on a 25 hp pump.', 'A customer runs a 25 hp pump')).toEqual(['25%']);
  });

  it('reads no model name, catalog number or bare number as a figure', () => {
    expect(figuresIn('The ACQ580 and the FC 202 both suit it, and G120X is a third of 3 options.', 'pumps')).toEqual([]);
  });

  it('ignores the question handed to the rep and the citation hosts', () => {
    expect(figuresIn('Ask them: "Is it 20% of your load?"\n\nNothing else. (abb.com)', 'x')).toEqual([]);
  });

  it('spells a page the way it spells a figure', () => {
    expect(canonical('Three to five years, 380\u2026480 V, 53 percent, a 10-year term, $ 1,200')).toBe(
      '3-5 year, 380-480 v, 53%, a 10 year term, $1200',
    );
  });

  it('holds a figure only where the page says it whole', () => {
    expect(pageHolds(canonical('pays back in 3-5 years'), '3-5 year')).toBe(true);
    expect(pageHolds(canonical('a 15 year life'), '5 year')).toBe(false);
    expect(pageHolds(canonical('a $1000 rebate'), '$100')).toBe(false);
    expect(pageHolds(canonical('rated 5.5 hp'), '5 hp')).toBe(false);
    expect(pageHolds(canonical('rated at 120 vac'), '120 v')).toBe(false);
  });

  it('holds a figure said whole later on a page that also has it inside a longer one', () => {
    expect(pageHolds(canonical('a 15 year life and a 5 year warranty'), '5 year')).toBe(true);
  });

  // the 2026 NEC answer on the QA server, held by IAEI's own wording yet counted unheld
  it('reads volts ac and volts dc as the VAC and VDC an answer writes', () => {
    const answer = 'Systems over 1000 VAC or 1500 VDC are redistributed into new articles. (iaeimagazine.org)';
    const page = canonical('Articles 265 through 270 now house requirements for systems over 1000 volts ac and 1500 volts dc');
    const figures = figuresIn(answer, 'What changes in the 2026 NEC?');
    expect(figures).toEqual(['1000 vac', '1500 vdc']);
    for (const f of figures) expect(pageHolds(page, f)).toBe(true);
  });

  // the largest distributors answer on the QA server, rounded to billions from a ranking that prints every digit
  it('holds money rounded to thousands, millions or billions against the page writing it in full', () => {
    const answer = '1. Wesco, $20.69B North American revenue\n2. Sonepar North America, $16.50B\n4. Rexel USA, $10.43B';
    const page = canonical('1 Wesco 20,689,680,000* 13000\n2 Sonepar North America 16,500,000,000 12700\n4 Rexel USA 10,433,737,258*');
    const figures = figuresIn(answer, 'Who are the largest electrical distributors?');
    expect(figures).toEqual(['$20.69b', '$16.50b', '$10.43b']);
    for (const f of figures) expect(pageHolds(page, f)).toBe(true);
    expect(pageHolds(canonical('revenue of $1.2 million'), canonical('$1,200,000'))).toBe(true);
  });

  it('still calls a rounded figure unheld when the page is further off than the rounding', () => {
    expect(pageHolds(canonical('sales of 20,640,000,000'), '$20.69b')).toBe(false);
    expect(pageHolds(canonical('a 2069 catalog page'), '$20.69b')).toBe(false);
  });
});

describe('checking a trade answer against the pages it cited', () => {
  it('calls a figure unheld only when every cited page was read and none holds it', async () => {
    const r = await checkTradeFigures(
      LED_Q,
      LED_ANSWER,
      src('a', 'b'),
      pages({ a: text('LED saves 53% before controls, paying back in 3 to 5 years'), b: text('400-watt metal halide fixtures') }),
    );
    expect(r).toMatchObject({ figures: ['3-5 year', '53%', '400 w', '1-3 year'], unheld: ['1-3 year'], unknown: [], pagesRead: 2 });
  });

  it('calls a missing figure unknown when a cited page past the six read may hold it', async () => {
    const six = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((u) => [u, text('53% and 3-5 years and 400 W')]));
    const r = await checkTradeFigures(LED_Q, LED_ANSWER, src('a', 'b', 'c', 'd', 'e', 'f', 'g'), pages(six));
    expect(r).toMatchObject({ unheld: [], unknown: ['1-3 year'], pagesRead: 6, pagesUnreadable: 0 });
  });

  it('calls a missing figure unknown when a cited page could not be read', async () => {
    const r = await checkTradeFigures(LED_Q, LED_ANSWER, src('a', 'b'), pages({ a: text('53% and 3-5 years and 400 W') }));
    expect(r).toMatchObject({ unheld: [], unknown: ['1-3 year'], pagesRead: 1, pagesUnreadable: 1, deadLinks: 0 });
  });

  it('counts a cited page that is not found as a dead citation', async () => {
    const r = await checkTradeFigures(LED_Q, LED_ANSWER, src('a'), pages({ a: { failed: 'dead' } }));
    expect(r).toMatchObject({ pagesRead: 0, deadLinks: 1, unknown: ['3-5 year', '53%', '400 w', '1-3 year'] });
  });

  it('has nothing to check with no figure or no source', async () => {
    expect(await checkTradeFigures('q', 'No figures here at all.', src('a'), pages({}))).toBeNull();
    expect(await checkTradeFigures(LED_Q, LED_ANSWER, [], pages({}))).toBeNull();
  });
});

describe('the monitor', () => {
  it('reports the unheld rate over what was settled, leaving unknown figures out of it', async () => {
    const m = new TradeFigureMonitor(true);
    m.read = pages({ a: text('53% and 3-5 years and 400 W'), c: text('nothing') });
    await m.run(LED_Q, LED_ANSWER, src('a'));
    await m.run(LED_Q, LED_ANSWER, src('a', 'b'));
    const h = m.health();
    expect(h).toMatchObject({ answers: 2, figures: 8, held: 6, unheld: 1, unknown: 1, pagesRead: 2, pagesUnreadable: 1 });
    expect(h.unheldRate).toBeCloseTo(1 / 7);
  });

  it('says nothing has been checked rather than reporting a clean zero', () => {
    expect(new TradeFigureMonitor(true).health().unheldRate).toBeNull();
  });

  it('reads no page when switched off', async () => {
    const m = new TradeFigureMonitor(false);
    let reads = 0;
    m.read = async () => {
      reads += 1;
      return { failed: 'refused' };
    };
    m.check(LED_Q, LED_ANSWER, src('a'));
    await new Promise((r) => setTimeout(r, 10));
    expect(reads).toBe(0);
  });

  it('forgets a check older than its window', async () => {
    const m = new TradeFigureMonitor(true);
    let now = 0;
    m.now = () => now;
    m.read = pages({ a: text('53% and 3-5 years and 400 W') });
    await m.run(LED_Q, LED_ANSWER, src('a'));
    now = 25 * 60 * 60 * 1000;
    expect(m.health()).toMatchObject({ answers: 0, figuresTotal: 4, unheldTotal: 1 });
  });

  it('is in the metrics beside the spoken figures, naming no figure', () => {
    const body = new HealthController(new MockDataProvider(), new GroundingMonitor(), new TradeFigureMonitor(true)).metrics();
    expect(body.tradeFigures).toMatchObject({ answers: 0, unheldRate: null, windowHours: 24 });
  });
});

describe('a searched trade answer is handed to the monitor', () => {
  class Searched implements ResearchProvider {
    async look(): Promise<never> {
      throw new Error('not used');
    }
    async explain(): Promise<TradeSearchResult> {
      return { text: `Spoken payback is 3-5 years.\n${TRADE_FORM_MARKER}\n${LED_ANSWER}`, sources: src('https://energy.gov/x') };
    }
  }

  class Recording extends TradeFigureMonitor {
    readonly seen: Array<{ question: string; sources: readonly SourceLink[] }> = [];
    override check(question: string, _written: string, sources: readonly SourceLink[]): void {
      this.seen.push({ question, sources });
    }
  }

  it('after the answer is built, with the question and its sources, and the answer is unchanged by it', async () => {
    const monitor = new Recording(true);
    const withIt = await new AnswerGenerationService(new FakeLlmProvider(), new Searched(), new CacheService(), monitor).industry(LED_Q);
    const without = await new AnswerGenerationService(new FakeLlmProvider(), new Searched(), new CacheService()).industry(LED_Q);
    expect(monitor.seen).toEqual([{ question: LED_Q, sources: src('https://energy.gov/x') }]);
    expect(withIt).toEqual(without);
  });
});
