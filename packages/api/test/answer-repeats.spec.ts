import { describe, it, expect } from 'vitest';
import { withoutRepeatedLines } from '../src/answer/repeats';

// the answer writer sometimes says a whisper twice, once in its own words and again in the feed's, which reads as the same point made twice

describe('a written answer that restates a whisper it has already given', () => {
  // whole whisper paragraphs pasted after the lines that already gave them
  it('drops a pasted whisper whose every distinctive figure an earlier line already gave', () => {
    const written = [
      'Whitten Solutions is a strong consolidation conversation.',
      '- 2464 orders over the past year, estimated excessive ordering cost of $33,523 per year.',
      '- 22744 was ordered 167 times over the past year, worth $5,985, with estimated excessive ordering cost of $2,202 per year.',
      '- 70547 was ordered 132 times over the past year, worth $4,095, with estimated excessive ordering cost of $1,660 per year.',
      '- This customer has placed 167 orders over the past year for the same item - 22744, worth a total of $5,985. Each order costs approximately $16 to fulfill. We would like to see orders consolidate to a maximum of 25 per year. We estimate that these excessive orders costs $2,202 per year. Please ask about consolidating their purchases.',
      '- This customer has placed 132 orders over the past year for the same item - 70547, worth a total of $4,095. Each order costs approximately $16 to fulfill. We would like to see orders consolidate to a maximum of 25 per year. We estimate that these excessive orders costs $1,660 per year. Please ask about consolidating their purchases.',
    ].join('\n');
    const out = withoutRepeatedLines(written).split('\n');
    expect(out).toHaveLength(4);
    expect(out.join('\n')).not.toMatch(/This customer has placed/);
  });

  // the feed's wording of a point the writer already made, beside figures it had not given
  it('drops a sentence an earlier line already said, and keeps the new figures beside it', () => {
    const written = [
      '- They have been active for 8 of the last 8 quarters, and their item range is above average versus customers of their type.',
      '- Gross profit average was 18% over the past year, below our average of 19% for this type of customer.',
      '- Their range of items purchased is above average for customers of their type. Average customers typically buy 478 items over the last two years, and best in class customers buy 1194 different skus. They have been active accounts for 8 of the last 8 quarters.',
    ].join('\n');
    const out = withoutRepeatedLines(written).split('\n');
    expect(out).toHaveLength(3);
    expect(out[2]).toBe(
      '- Average customers typically buy 478 items over the last two years, and best in class customers buy 1194 different skus.',
    );
  });

  it('leaves alone different whispers that share their wording but not their figures', () => {
    const written = [
      '- Electronics: purchased $787 over the last 24 months, potential $356,275.',
      '- Telecommunications: purchased $11 over the last 24 months, potential $136,750.',
      '- Engineering Services: purchased $0 over the last 24 months, potential $15,411.',
      '- Plumbing Supplies margin is 14.8% on $482,402 purchases in the last year, versus peer accounts at 21.0%.',
      '- Power Generation margin is 12.1% on $300,012 purchases in the last year, versus peer accounts at 19.0%.',
    ].join('\n');
    expect(withoutRepeatedLines(written)).toBe(written);
  });

  // the same feed sentence about a different group, where the group's name is the whole of the difference
  it('keeps a sentence that names something no earlier line did', () => {
    const written = [
      '- [Wallet Share Expansion] There is a sales opportunity in Electronics. The customer has purchased $787 over the last 24 months, but they could potentially buy $356,275.',
      '- [Wallet Share Expansion] There is a sales opportunity in Telecommunications. The customer has purchased $11 over the last 24 months, but they could potentially buy $136,750.',
    ].join('\n');
    expect(withoutRepeatedLines(written)).toBe(written);
  });

  it('never touches the title, the lead line or a line with nothing said before it', () => {
    const written = ['## Whitten Solutions', 'Account 579, Installer, buying Plumbing Supplies.', '- 2464 orders over the past year.'].join(
      '\n',
    );
    expect(withoutRepeatedLines(written)).toBe(written);
  });
});
