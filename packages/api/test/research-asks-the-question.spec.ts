import { describe, expect, it } from 'vitest';
import { searchPrompt } from '../src/research/web-search';

const ASKED = 'do Lutron make an energy management system';

describe('a product search carries the question, not just the company', () => {
  it.each(['where are they located?', 'who owns them?', 'when was the company founded?'])(
    'asks only the specific company question: %s',
    (question) => {
      const p = searchPrompt('1313 OWNER LLC', 'background', null, null, question, null, true);
      expect(p).toContain(question);
      expect(p).toContain('1313 OWNER LLC');
      expect(p).toContain('Leave out a general profile and facts unrelated to it');
      expect(p).not.toContain('SEPARATE web search for each');
    },
  );
  it('puts the rep question in the ask when the subject is broader than it', () => {
    // subject "Lutron" alone comes back with downlights and wallplate specifications, sourced and on tier and no answer to what was asked
    const p = searchPrompt('Lutron', 'technical', null, null, ASKED);
    expect(p).toContain('energy management system');
  });

  it('still names the subject, since that is what the identity rule is written against', () => {
    const p = searchPrompt('Lutron', 'technical', null, null, ASKED);
    expect(p).toContain('"Lutron"');
  });

  it('carries the question on a supply search too', () => {
    expect(searchPrompt('Lutron', 'availability', null, null, 'do we carry Lutron dimmers')).toContain('dimmers');
  });

  it('works with no question, which is how the voice path calls it when it only has a subject', () => {
    const p = searchPrompt('Schneider QO120', 'technical', null, null);
    expect(p).toContain('Schneider QO120');
  });

  it('does not repeat the question when it says no more than the subject does', () => {
    // a question that is only the subject again reads to the model as a second requirement, and the identity rule already names it twice
    const p = searchPrompt('Schneider QO120', 'technical', null, null, 'Schneider QO120');
    expect(p).not.toContain('What the rep asked');
    expect(searchPrompt('Lutron', 'technical', null, null, ASKED)).toContain('What the rep asked');
  });

  it('leaves a company sweep alone', () => {
    const p = searchPrompt('MERCURY MARINE', 'background', null, null, 'what is happening at Mercury Marine');
    expect(p).not.toContain('Use the manufacturer');
  });
});
