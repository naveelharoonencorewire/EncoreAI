import { describe, it, expect } from 'vitest';
import { INDUSTRY_SPOKEN_SENTENCES, NO_TRADE_ANSWER, shortSpokenForm, tradeDraftFrom, tradeFormsFrom } from '@nudge/shared';

// an unparsable answer served as both forms has a JSON fragment read aloud to a rep

const LONG = [
  'Plants of this kind run compressed air around the clock.',
  'Leaks are the usual loss and they creep up quietly.',
  'A survey pays back inside a year on most sites, though it depends on run hours.',
  'Maintenance teams are the ones who feel it first.',
  'Purchasing signs it off once the payback is written down.',
  'What does their downtime cost an hour?',
].join(' ');

describe('a trade answer that came back in the shape it was asked for', () => {
  it('keeps the two forms apart', () => {
    const draft = tradeDraftFrom('{"spoken":"Short form.","written":"The longer written page."}');
    expect(draft).toEqual({ spoken: 'Short form.', written: 'The longer written page.' });
  });
});

describe('bold in a trade answer', () => {
  const BOLD = '**Ameren Missouri BizSavers:** Cash incentives. The range is **30-50 weeks**.';

  it('comes off the written form, where the page shows the stars and reads a line opening with them as the framing', () => {
    expect(tradeFormsFrom(`Spoken.\n---WRITTEN---\n${BOLD}`)?.written).toBe(
      'Ameren Missouri BizSavers: Cash incentives. The range is 30-50 weeks.',
    );
    expect(tradeDraftFrom(JSON.stringify({ spoken: BOLD, written: BOLD }))).toEqual({
      spoken: 'Ameren Missouri BizSavers: Cash incentives. The range is 30-50 weeks.',
      written: 'Ameren Missouri BizSavers: Cash incentives. The range is 30-50 weeks.',
    });
  });

  it('takes the stars off a title set in italics, and leaves a lone star in a figure alone', () => {
    const ITALIC = "According to *Electrical Wholesaling's* 2026 ranking, Wesco leads. A 5 * 3 grid stays.";
    expect(tradeFormsFrom(`Spoken.\n---WRITTEN---\n${ITALIC}`)?.written).toBe(
      "According to Electrical Wholesaling's 2026 ranking, Wesco leads. A 5 * 3 grid stays.",
    );
    expect(tradeDraftFrom(JSON.stringify({ spoken: ITALIC, written: ITALIC }))?.written).not.toContain('*Electrical');
  });
});

describe('a trade answer that came back in half the shape', () => {
  it('shortens the written page rather than reading the whole thing aloud', () => {
    const draft = tradeDraftFrom(JSON.stringify({ written: LONG }));
    expect(draft).not.toBeNull();
    expect(draft?.written).toBe(LONG);
    // what a rep driving hears is the front of it, not the page
    expect(draft?.spoken.length).toBeLessThan(LONG.length);
    expect(draft?.spoken).toContain('compressed air');
    expect(draft?.spoken).not.toContain('Purchasing signs it off');
  });

  it('uses the spoken form for the screen when only that came back', () => {
    const draft = tradeDraftFrom('{"spoken":"Short form only."}');
    expect(draft).toEqual({ spoken: 'Short form only.', written: 'Short form only.' });
  });
});

describe('a trade answer that came back in no usable shape', () => {
  it.each([
    ['empty strings', '{"spoken":"","written":""}'],
    ['an empty object', '{}'],
    ['the wrong keys', '{"answer":"something"}'],
    ['a nested shape', '{"answer":{"spoken":"x"}}'],
    ['a cut-off fragment', '{"spoken":"Plants of this kind run comp'],
    ['not json at all', 'Plants of this kind run compressed air.'],
    ['a bare array', '[1,2,3]'],
    ['json null', 'null'],
  ])('serves nothing rather than reading %s out loud', (_name, content) => {
    const draft = tradeDraftFrom(content);
    expect(draft).toBeNull();
  });

  it('never lets a brace or a quoted key reach a rep', () => {
    for (const content of ['{"spoken":"","written":""}', '{}', '{"spoken":"cut off']) {
      const draft = tradeDraftFrom(content);
      const said = `${draft?.spoken ?? ''} ${draft?.written ?? ''}`;
      expect(said).not.toContain('{');
      expect(said).not.toContain('"spoken"');
    }
  });

  it('has an honest line to serve in its place', () => {
    expect(NO_TRADE_ANSWER.length).toBeGreaterThan(0);
    expect(NO_TRADE_ANSWER).not.toContain('{');
  });

  it('does not treat a non-string as an answer', () => {
    expect(tradeDraftFrom('{"spoken":42,"written":{"a":1}}')).toBeNull();
  });
});

describe('shortening a written page for speech', () => {
  it('takes whole sentences and stops', () => {
    const short = shortSpokenForm(LONG);
    expect(short.split('.').filter((s) => s.trim().length > 0)).toHaveLength(INDUSTRY_SPOKEN_SENTENCES);
    expect(LONG).toContain(short.trim());
  });

  it('leaves something already short alone', () => {
    expect(shortSpokenForm('One sentence only.')).toBe('One sentence only.');
  });
});

describe('a described customer whose written page came back without its spoken form', () => {
  const page = [
    'Missing categories: Fittings, connectors and supports.',
    'Suggested products: Couplings, bushings and straps.',
    'Positioning: A complete raceway package.',
    'Next action: Review one recent conduit order.',
  ].join('\n');

  // a line is not read out as "Next action: Review their five most-purchased conduit items" inside a quote
  it('reads the front of the page without the names each line starts with', () => {
    const spoken = tradeFormsFrom(page)?.spoken ?? '';
    expect(spoken).toBe('Fittings, connectors and supports. Couplings, bushings and straps. A complete raceway package.');
    expect(spoken).not.toMatch(/Missing categories|Suggested products|Positioning|Next action/);
  });

  it('keeps the names on the written page, where they are what the rep reads by', () => {
    expect(tradeFormsFrom(page)?.written).toBe(page);
  });
});
