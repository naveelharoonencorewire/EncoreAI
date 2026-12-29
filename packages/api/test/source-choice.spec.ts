import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { turnForSourceChoice } from '../src/classification/source-choice';
import type { MergedTurn } from '../src/classification/classification.service';

// asked about an account they hold and told to pick, a rep answering "what is published" must not be read the account's own figures

function turn(classification: Partial<Classification>): MergedTurn {
  return {
    classification: {
      intent: 'customer_briefing',
      confidence: 0.9,
      entities: { customerName: null, productName: null, period: null, region: null },
      ...classification,
    } as Classification,
    customerName: null,
    period: null,
    region: null,
    itemCode: null,
    invoiceNumber: null,
    itemQuery: null,
    latestInvoice: false,
  };
}

describe('the source a rep picked is the source they get', () => {
  it('sends the published choice to the published route, whatever the re-read came back as', () => {
    const t = turnForSourceChoice(turn({ intent: 'customer_briefing' }), 'published', 'I-AUTOMATION');
    expect(t.classification.intent).toBe('research');
  });

  it('gives that route something to look up, since a re-read about their account carries no subject', () => {
    const t = turnForSourceChoice(turn({ intent: 'customer_briefing' }), 'published', 'I-AUTOMATION');
    expect(t.classification.researchSubject).toBe('I-AUTOMATION');
    expect(t.classification.researchNeeds).toBe('background');
  });

  it('keeps a subject the re-read did find rather than replacing it with the account name', () => {
    const t = turnForSourceChoice(
      turn({ intent: 'research', researchSubject: 'iAutomation Florida', researchNeeds: 'people' }),
      'published',
      'I-AUTOMATION',
    );
    expect(t.classification.researchSubject).toBe('iAutomation Florida');
    expect(t.classification.researchNeeds).toBe('people');
  });

  it('sends the figures choice to their own figures, whatever the re-read came back as', () => {
    const t = turnForSourceChoice(turn({ intent: 'research', researchSubject: 'I-AUTOMATION' }), 'figures', 'I-AUTOMATION');
    expect(t.classification.intent).toBe('customer_briefing');
    expect(t.customerName).toBe('I-AUTOMATION');
  });

  it('leaves the other half of a compound question alone, so picking a source cannot lose it', () => {
    const asks = [{ intent: 'industry_knowledge' as const }];
    for (const choice of ['published', 'figures'] as const) {
      expect(turnForSourceChoice(turn({ alsoAsked: asks }), choice, 'I-AUTOMATION').classification.alsoAsked).toEqual(asks);
    }
  });
});
