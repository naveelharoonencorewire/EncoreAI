import type { FollowUp, IntentName, QualifierChoice } from '@nudge/shared';
import type { MergedTurn } from './classification.service';

const ABOUT_THE_PRODUCT = new Set<IntentName>(['research', 'industry_knowledge']);

const THE_TRADE: FollowUp = { intent: 'industry_knowledge' };

// for the account it's how to sell the product to them, from their own lines with the trade beside it, and in general it's the product with no account
export function turnForQualifier(again: MergedTurn, choice: QualifierChoice, account: string, product: string): MergedTurn {
  const c = again.classification;
  const settled = { requiresClarification: false, clarificationQuestion: null, recommendedTool: null };
  if (choice === 'general') {
    return {
      ...again,
      customerName: null,
      classification: {
        ...c,
        ...settled,
        intent: ABOUT_THE_PRODUCT.has(c.intent) ? c.intent : 'industry_knowledge',
        researchSubject: c.researchSubject ?? product,
        alsoAsked: [],
        entities: { ...c.entities, customerName: null },
      },
    };
  }
  return {
    ...again,
    customerName: account,
    classification: {
      ...c,
      ...settled,
      intent: 'recommendation',
      // the product is no company, and kept as the subject it would be stripped from the trade's question like the account's name
      researchSubject: null,
      alsoAsked: [THE_TRADE],
      entities: { ...c.entities, customerName: account },
    },
  };
}
