import { describe, it, expect } from 'vitest';
import { asksHowToSellIt, partsListed, sellingQuestionFor } from '@nudge/shared';

// a pasted list of parts asking what each is, how it works, why customers buy it and how to sell it gets every part answered, not one

const PASTED =
  "For this list I want you to explain what the item is, how it functions in real world applications, why customers might buy it, and how I can sell it's features. Allen-Bradley 1734-IE8C; Siemens 3SK1111-1AB30; Banner Engineering Q4XTKLAF300-Q8; Phoenix Contact 2904600; ABB AF26-30-00-13; Eaton XTCE018C10TD; Schneider Electric LC1D18G7; SICK W4S-3F2132; Turck BI5-M18-AP6X-H1141; WAGO 750-455; Weidmüller UR20-4AI-UI-16; Lutron RMJS-8T-DV-B";

describe('a list of parts in one message', () => {
  it('reads every part with its maker and leaves the instruction behind', () => {
    const parts = partsListed(PASTED);
    expect(parts).toHaveLength(12);
    expect(parts[0]).toBe('Allen-Bradley 1734-IE8C');
    expect(parts[11]).toBe('Lutron RMJS-8T-DV-B');
  });

  it('reads one part, or prose with a number in it, as no list', () => {
    expect(partsListed('What is the Siemens 3SK1111-1AB30?')).toEqual([]);
    expect(partsListed('what were their sales in 2025; and in 2024')).toEqual([]);
  });

  it('hears a question about selling a part, and not one about what it is', () => {
    expect(asksHowToSellIt(PASTED)).toBe(true);
    expect(
      asksHowToSellIt(
        'What is the Allen-Bradley 1734-IE8C? Explain what it is, how it functions in real world applications, why customers buy it, and how I can sell its features.',
      ),
    ).toBe(true);
    expect(asksHowToSellIt('What is the Siemens Q120?')).toBe(false);
    // a selling question wants the application and adjacent items, not the identification alone
    expect(
      asksHowToSellIt(
        'What is an Allen-Bradley 140M-C2E-B40, what application is it used in, and what four adjacent items should a sales rep ask about?',
      ),
    ).toBe(true);
    expect(asksHowToSellIt('What is the Siemens Q120 rated at?')).toBe(false);
    expect(sellingQuestionFor('WAGO 750-455')).toContain('how should a distributor');
  });
});
