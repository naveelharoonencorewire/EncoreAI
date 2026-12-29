import { describe, expect, it } from 'vitest';
import { INDUSTRY_BASIS, TRADE_FIGURES_MAX, tradeFigures, withBasis, withSources } from '@nudge/shared';

// asked for a payback figure out loud, it must not say it would be making one up while holding pages that carry it

const ANSWER = [
  'A warehouse high bay retrofit pays back in about two to four years.',
  'The Department of Energy reports 53 percent energy savings before controls.',
  'What do they pay per kilowatt hour?',
].join(' ');

describe('what a trade answer lets the spoken path quote', () => {
  it('carries the sentence a figure sits in, not the figure on its own', () => {
    const figures = tradeFigures(ANSWER);
    expect(figures).toHaveLength(2);
    // the spoken form writes a range as words, so a reader looking only for digits finds nothing in it
    expect(figures[0]).toContain('two to four years');
    // a number quoted without the words around it is a number that can be attached to anything
    expect(figures[1]).toContain('53 percent energy savings before controls');
  });

  // a model told to copy a value exactly reads out any label in front of it, such as "General industry knowledge"
  it('puts no label in front of one, because the model reads it out', () => {
    for (const f of tradeFigures(ANSWER)) expect(f.startsWith(INDUSTRY_BASIS)).toBe(false);
    expect(tradeFigures(ANSWER)[0]).toBe('A warehouse high bay retrofit pays back in about two to four years.');
  });

  it('leaves out the sentences carrying no figure at all', () => {
    expect(tradeFigures(ANSWER).some((f) => f.includes('What do they pay'))).toBe(false);
  });

  it('says nothing when the answer named no figure', () => {
    expect(tradeFigures('Plants of this kind care about uptime and commissioning.')).toEqual([]);
  });

  // the spoken form and the written one say the same thing, and the list is read by a model
  it('drops a repeat and caps the list', () => {
    const twice = `${ANSWER}\n${ANSWER}`;
    expect(tradeFigures(twice)).toHaveLength(2);
    const many = Array.from({ length: 12 }, (_, i) => `Payback in case ${i} ran to ${i} years.`).join(' ');
    expect(tradeFigures(many)).toHaveLength(TRADE_FIGURES_MAX);
  });

  // the basis line and the link rows are not sentences of the answer, and a url is full of digits
  it('takes nothing from the pill or the links', () => {
    const written = withSources(withBasis(ANSWER), [{ name: 'DOE', url: 'https://energy.gov/2024/a' }]);
    const figures = tradeFigures(written);
    expect(figures.some((f) => f.includes('energy.gov'))).toBe(false);
    expect(figures.some((f) => f.includes(INDUSTRY_BASIS.toLowerCase()))).toBe(false);
    expect(figures).toHaveLength(2);
  });
});
