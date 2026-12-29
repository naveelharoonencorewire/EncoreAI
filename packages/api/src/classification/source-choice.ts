import type { SourceChoice } from '@nudge/shared';
import type { MergedTurn } from './classification.service';

// both halves of the choice are pinned, or asking for the published record gets answered from their own figures
export function turnForSourceChoice(
  again: MergedTurn,
  choice: SourceChoice,
  held: string | null,
  several: string | null = null,
): MergedTurn {
  // what is published about words several accounts start with is the trade they read as, with no one company to look up
  if (several && choice === 'published') {
    const c = again.classification;
    return {
      ...again,
      customerName: null,
      classification: { ...c, intent: 'industry_knowledge', entities: { ...c.entities, customerName: null } },
    };
  }
  const customerName = held ?? again.customerName;
  if (choice === 'figures') {
    return { ...again, customerName, classification: { ...again.classification, intent: 'customer_briefing' } };
  }
  const c = again.classification;
  return {
    ...again,
    customerName,
    classification: {
      ...c,
      intent: 'research',
      // a re-read that came back as a question about their account carries no subject, and research with none of one asks what to look into
      researchSubject: c.researchSubject ?? customerName ?? null,
      researchNeeds: c.researchNeeds ?? 'background',
    },
  };
}
