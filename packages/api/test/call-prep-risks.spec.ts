import { describe, it, expect } from 'vitest';
import { asksAboutRisk, productTypesAsked, riskLines } from '@nudge/shared';

// a pre-call briefing asked for risk names it, from the lines that show one, in words that carry only those lines' own figures

const AWS = [
  "This account has purchases of $733,681 over the last 12 months, which is UP from sales of $438,091 from the previous year. In the last 90 days they've purchased $101,543.",
  "Their sales were 100% stock orders and 0% drop shipments. They've purchased 80 different items over the last two years. Their largest product category is IAD, which were 100% of their total purchases over the last two years.",
  'Of the 80 different items purchased over the last two years, 0 were purchased frequently, accounting for 0% of their total purchases. The remaining 80 items were purchased less than once a quarter, and make up 100% of their total purchases.',
  'Their range of items purchased is above average for customers of their type. They have been active accounts for 8 of the last 8 quarters.',
];

describe('the risks on a pre-call briefing', () => {
  it('is asked for in the words, and pricing risk is its own question', () => {
    expect(asksAboutRisk('Include trend, order behavior, product concentration, risk, opportunity, and three questions to ask.')).toBe(
      true,
    );
    expect(asksAboutRisk('what is their pricing risk')).toBe(false);
    expect(asksAboutRisk('give me three questions to ask')).toBe(false);
  });

  it('names one line carrying the account and no repeat buying, and nothing that is not there', () => {
    const r = riskLines(AWS);
    expect(r.lines).toEqual([
      'Concentration: IAD is 100% of what they buy, so one line slipping moves the whole account.',
      'No repeat buying: none of their items is bought frequently, so nothing ties them to you from one month to the next.',
    ]);
    expect(r.from).toEqual([AWS[1], AWS[2]]);
  });

  it('reads falling sales, a thin margin and patchy buying where the lines show them', () => {
    const r = riskLines([
      'This account has purchases of $5,046,510 over the last 12 months, which is DOWN from sales of $5,311,818 from the previous year.',
      'Gross profit average was 0%, below our average of 15% for this type of customer.',
      'They have been active accounts for 4 of the last 8 quarters.',
    ]);
    expect(r.lines).toEqual([
      'Falling sales: they are buying less than the year before.',
      'Thin margin: 0% against 15% for their type.',
      'Patchy buying: active in 4 of the last 8 quarters.',
    ]);
  });
});

describe('how many product types were asked for', () => {
  it('reads two hypotheses as two, and leaves an unnumbered ask at three', () => {
    expect(productTypesAsked('combine verified external facts with our account data to give two relevant sales hypotheses')).toBe(2);
    expect(productTypesAsked('give me one product line to raise')).toBe(1);
    expect(productTypesAsked('what products should I recommend to them')).toBe(3);
  });
});
