import { describe, it, expect } from 'vitest';
import { onATestHost } from '@nudge/shared';
import { findingsFrom, wholeAnswer } from '../src/research/web-search';
import type { UrlCitation } from '../src/research/web-search';

// a maker's test site is a copy a rep can't rely on and a link a customer can't open, so it's never a source

const UAT = 'https://uat.appleton.emerson.com/en-us/catalog/solahd-scp-x';
const LIVE = 'https://www.appleton.emerson.com/en-us/catalog/solahd-scp-x';

function cite(text: string, url: string, title: string): UrlCitation {
  const at = text.indexOf(`([${title}]`);
  return { type: 'url_citation', url, title, start_index: at, end_index: text.indexOf('))', at) + 2 };
}

describe('a source on a test site', () => {
  it('is a test host only where a label before the domain says so', () => {
    expect(onATestHost(UAT)).toBe(true);
    expect(onATestHost('https://staging.example.com/page')).toBe(true);
    expect(onATestHost('https://qa-www.example.com/page')).toBe(true);
    expect(onATestHost('https://dev2.example.com/page')).toBe(true);
    expect(onATestHost(LIVE)).toBe(false);
    expect(onATestHost('https://test.com/page')).toBe(false);
    expect(onATestHost('https://dev.to/post')).toBe(false);
    expect(onATestHost('https://www.testequity.com/product')).toBe(false);
    expect(onATestHost('https://developer.example.com/docs')).toBe(false);
  });

  it('is left out of research findings, and the live site kept', () => {
    const text = 'The SCP-X is sealed to IP67 ([SolaHD](uat)). It mounts outside the panel ([SolaHD live](live)).';
    const filled = text.replace('(uat)', `(${UAT})`).replace('(live)', `(${LIVE})`);
    const found = findingsFrom(filled, [cite(filled, UAT, 'SolaHD'), cite(filled, LIVE, 'SolaHD live')], new Date().toISOString());
    expect(found.map((f) => f.url)).toEqual([LIVE]);
  });

  it('is cut from a trade answer, from its text and from its sources', () => {
    const text = `SolaHD makes DC power supplies ([SolaHD](${UAT})) and power conditioners ([SolaHD live](${LIVE})).`;
    const whole = wholeAnswer([{ type: 'output_text', text, annotations: [cite(text, UAT, 'SolaHD'), cite(text, LIVE, 'SolaHD live')] }]);
    expect(whole.sources.map((s) => s.url)).toEqual([LIVE]);
    expect(whole.text).not.toContain('uat.');
    expect(whole.text).toContain(LIVE);
  });
});
