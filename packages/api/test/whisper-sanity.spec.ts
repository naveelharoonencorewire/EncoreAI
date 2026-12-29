import { describe, it, expect } from 'vitest';
import { checkWhisperText } from '../src/validation/whisper-sanity';

// every string below is a real whisper, copied word for word, so the rules are tested against what actually ships
const REAL = {
  costPerOrder:
    'This account has placed an excessive amount of single line item orders. They placed 369 orders last year, which is 67% of their 548 total orders. Their average order size was $375. Each order costs $9,768 to fulfill.',
  hundredPercentDrop:
    'In the most recent quarter sales in PLC were $24. Their previous quarterly average was $10,428, a drop of $10,404 or 100%. This drop should be reviewed with the customer.',
  soundControl:
    'In the most recent quarter sales in Control were $22,356. Their previous quarterly average was $33,635, a drop of $11,279 or 34%. This drop should be reviewed with the customer.',
  soundPercentage:
    'This customer has quarterly sales of $22,356 in Control. A year ago their quarterly average was $34,257. This difference of $11,900 is a 34.7% drop in sales. We should review how to regain these lost sales.',
  soundOpportunity:
    'There is a sales opportunity in Sensors. The customer has purchased $0 over the last 24 months, but they could potentially buy $203,903. We should review their needs to confirm if there is opportunity in this product line.',
};

describe('a served figure can be traceable and still be nonsense', () => {
  it('catches an order costing more to handle than it is worth', () => {
    const issues = checkWhisperText(REAL.costPerOrder);
    expect(issues.map((i) => i.rule)).toContain('cost-per-order-exceeds-order-value');
    expect(issues[0].detail).toContain('9,768');
  });

  it('catches a hundred percent drop where the customer is still buying', () => {
    const issues = checkWhisperText(REAL.hundredPercentDrop);
    expect(issues.map((i) => i.rule)).toContain('drop-of-100-percent-with-sales-remaining');
    expect(issues[0].detail).toContain('99.77');
  });

  it('passes the same shape of whisper when the arithmetic holds', () => {
    expect(checkWhisperText(REAL.soundControl)).toEqual([]);
  });

  it('passes a percentage that agrees with the two figures beside it', () => {
    expect(checkWhisperText(REAL.soundPercentage)).toEqual([]);
  });

  it('leaves an ordinary opportunity whisper alone', () => {
    expect(checkWhisperText(REAL.soundOpportunity)).toEqual([]);
  });

  it('catches a stated difference that does not subtract', () => {
    const broken =
      'In the most recent quarter sales in PLC were $24. Their previous quarterly average was $10,428, a drop of $9,000 or 86%.';
    expect(checkWhisperText(broken).map((i) => i.rule)).toContain('stated-difference-does-not-subtract');
  });

  it('says nothing about text with no figures in it', () => {
    expect(checkWhisperText('We should review their needs with the customer.')).toEqual([]);
  });
});
