import { describe, expect, it } from 'vitest';
import { asksAboutTheSpec, correctedNeeds } from '@nudge/shared';

// a background sweep is five angles and about three times as slow as a technical ask, which is one

// manufacturer questions, every one of them a comparison, none a question about one company
const COMPARISONS = [
  'When should I sell a Siemens SINAMICS drive instead of a Siemens soft starter?',
  "What's the difference between Rockwell CompactLogix and ControlLogix?",
  'When should I use a Siemens S7-1200 instead of an S7-1500?',
  'How do Schneider Altivar, TeSys and Modicon work together?',
  'Where does Lutron Vive fit?',
  'What does Panduit bring to an industrial Ethernet project?',
];

// what a background sweep is actually for, and taking these off it would cost the rep the briefing
const WHAT_A_COMPANY_IS_DOING = [
  'What is happening at Mercury Marine at the moment?',
  'what are they up to',
  'anything going on with them',
  'what should I know before I see them',
  'has Charter Steel been in the news',
];

describe('a comparison is answered out of the specifications', () => {
  it('reads every one of the manufacturer questions as a spec question', () => {
    for (const q of COMPARISONS) expect(asksAboutTheSpec(q), q).toBe(true);
  });

  it('takes them off the sweep and onto the targeted ask', () => {
    for (const q of COMPARISONS) expect(correctedNeeds('background', q), q).toBe('technical');
  });

  it('leaves a question about what a company is doing on the sweep', () => {
    for (const q of WHAT_A_COMPANY_IS_DOING) {
      expect(asksAboutTheSpec(q), q).toBe(false);
      expect(correctedNeeds('background', q), q).toBe('background');
    }
  });

  // the existing availability correction has to keep working
  it("still moves an availability question that is not about the distributor's own shelves", () => {
    expect(correctedNeeds('availability', 'how long does a VIVE system take to install')).toBe('technical');
    expect(correctedNeeds('availability', 'can we get a Square D breaker by Friday')).toBe('availability');
  });

  it('leaves the other two needs alone', () => {
    expect(correctedNeeds('people', 'who runs engineering at Mercury Marine')).toBe('people');
    expect(correctedNeeds('technical', 'what is the IP rating on that enclosure')).toBe('technical');
  });
});
