import { describe, it, expect } from 'vitest';
import type { ComparisonPoint, IncentiveProgram } from '@nudge/shared';
import { canonical } from '../src/common/trade-figures.monitor';
import type { PageRead } from '../src/common/trade-figures.monitor';
import { checkedPoints, checkedPrograms, FULL_PAGE_CHARS, onMakersSite, rangeOnItsPages } from '../src/answer/passage-check';

const filler = ' The rest of the page describes the product line, its housings and its accessories.'.repeat(40);
const full = (text: string): PageRead => ({ text: canonical(text + filler) });
const reader =
  (pages: Record<string, PageRead>) =>
  async (url: string): Promise<PageRead> =>
    pages[url] ?? { failed: 'refused' };

const point = (p: Partial<ComparisonPoint> & { passage: string; url: string }): ComparisonPoint => ({
  criterion: 'lifecycle',
  side: 'incumbent',
  ...p,
});

describe("a point is kept only on its maker's own site", () => {
  it("reads the maker's site from its name, and from the sites a name does not spell", () => {
    expect(onMakersSite('https://www.eaton.com/us/en-us/wavelinx.html', 'Eaton')).toBe(true);
    expect(onMakersSite('https://www.se.com/us/en/product/QO120', 'Schneider Electric')).toBe(true);
    expect(onMakersSite('https://www.se.com/us/en/product/QO120', 'Square D')).toBe(true);
    expect(onMakersSite('https://www.ab.com/en-us/140m', 'Allen-Bradley')).toBe(true);
  });

  it("refuses a rival's site and a government page as the maker's word", () => {
    expect(onMakersSite('https://www.se.com/us/en/siemens-compare', 'Siemens')).toBe(false);
    expect(onMakersSite('https://www.signify.com/acuity', 'Acuity')).toBe(false);
    expect(onMakersSite('https://www.energy.gov/eere/eaton', 'Eaton')).toBe(false);
    expect(onMakersSite('not a url', 'Eaton')).toBe(false);
  });

  it('drops the Siemens claim read off se.com and keeps the Eaton one on eaton.com', async () => {
    const kept = await checkedPoints(
      [
        point({ passage: 'Eaton WaveLinx commissions from a phone', url: 'https://www.eaton.com/wavelinx' }),
        point({ passage: 'Siemens breakers trip faster', url: 'https://www.se.com/compare' }),
      ],
      'Siemens',
      'Eaton',
      undefined,
    ).then((ps) => ps.map((p) => p.url));
    expect(kept).toEqual([]);
    const proposing = await checkedPoints(
      [point({ side: 'proposing', passage: 'Eaton WaveLinx commissions from a phone', url: 'https://www.eaton.com/wavelinx' })],
      'Siemens',
      'Eaton',
      undefined,
    );
    expect(proposing).toHaveLength(1);
  });
});

describe("a passage's figures checked against its page", () => {
  const url = 'https://www.eaton.com/wavelinx';
  const passage = 'WaveLinx cuts lighting energy by up to 30%';

  it('drops a passage whose figure is missing from its page read in full', async () => {
    const read = reader({ [url]: full('WaveLinx is a wireless lighting control system.') });
    expect(await checkedPoints([point({ passage, url })], 'Eaton', null, read)).toEqual([]);
  });

  it('keeps it where the page holds the figure', async () => {
    const read = reader({ [url]: full('WaveLinx cuts lighting energy by up to 30 percent in open offices.') });
    expect(await checkedPoints([point({ passage, url })], 'Eaton', null, read)).toHaveLength(1);
  });

  it('keeps it where the page could not be read, or came back too short to be the whole page', async () => {
    expect(await checkedPoints([point({ passage, url })], 'Eaton', null, reader({}))).toHaveLength(1);
    const stub = reader({ [url]: { text: canonical('Subscribe to read the rest of this article.') } });
    expect('Subscribe to read the rest of this article.'.length).toBeLessThan(FULL_PAGE_CHARS);
    expect(await checkedPoints([point({ passage, url })], 'Eaton', null, stub)).toHaveLength(1);
  });

  it('reads no page for a passage with no figure in it', async () => {
    let reads = 0;
    const read = async (): Promise<PageRead> => {
      reads += 1;
      return full('nothing');
    };
    await checkedPoints([point({ passage: 'WaveLinx commissions from a phone', url })], 'Eaton', null, read);
    expect(reads).toBe(0);
  });

  it('checks an incentive program against its own page', async () => {
    const program: IncentiveProgram = {
      name: 'ComEd Lighting Controls',
      kind: 'utility',
      url: 'https://www.comed.com/controls',
      qualifies: 'Networked lighting controls in existing commercial buildings',
      amount: { dollars: 0.5, per: 'project', said: '$0.50 per square foot' },
    };
    const without = reader({ [program.url]: full('Networked lighting controls in existing commercial buildings qualify.') });
    expect(await checkedPrograms([program], without)).toEqual([]);
    const withIt = reader({ [program.url]: full('Incentives of $0.50 per square foot for networked lighting controls.') });
    expect(await checkedPrograms([program], withIt)).toHaveLength(1);
  });
});

describe('a saving range checked against its pages', () => {
  const sources = [{ name: 'NEEP', url: 'https://www.energy.gov/neep' }];

  it('sets aside 29% to 63% when the one page, read in full, says 29% only', async () => {
    const read = reader({ [sources[0].url]: full('Controls save approximately 29% over the installed base of lighting controls.') });
    expect(await rangeOnItsPages({ low: 29, high: 63 }, sources, read)).toBe(false);
  });

  it('keeps a range the page gives as "29 to 63 percent"', async () => {
    const read = reader({ [sources[0].url]: full('Savings ran from 29 to 63 percent across the sites studied.') });
    expect(await rangeOnItsPages({ low: 29, high: 63 }, sources, read)).toBe(true);
  });

  it('keeps it while any of its pages could not be read in full', async () => {
    const two = [...sources, { name: 'A paywall', url: 'https://example.org/paywalled' }];
    const read = reader({ [sources[0].url]: full('Controls save approximately 29%.') });
    expect(await rangeOnItsPages({ low: 29, high: 63 }, two, read)).toBe(true);
    expect(await rangeOnItsPages({ low: 29, high: 63 }, sources, undefined)).toBe(true);
  });
});
