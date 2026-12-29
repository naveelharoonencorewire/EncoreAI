import type { IntentName, ToolName } from '../intents';
import type { RevenueFocus } from './revenue';
import type { ItemSort, ItemView, ProductGroupFilter } from './metrics';
import type { GroupView, PeriodWindow } from './group-performance';
import type { PortfolioView } from './portfolio';
import type { UnsupportedTopic } from './gaps';
import type { FollowUp } from './also-asked';
import type { ResearchNeeds } from './research';

export type Period = 'last_quarter' | 'last_year' | 'last_30_days' | 'this_year' | { from: string; to: string };

export interface ClassificationEntities {
  customerName: string | null;
  productName: string | null;
  period: Period | null;
  region: string | null;
  itemCode?: string | null;
  invoiceNumber?: string | null;
  // what the rep called the item in words, since reps cannot speak a SKU
  itemQuery?: string | null;
  latestInvoice?: boolean;
  // how much of the item, the codes or the kind of product they bought, a total and not its order lines
  itemTotal?: boolean;
}

export interface Classification {
  intent: IntentName;
  greetingOnly?: boolean;
  // a routing signal, uncalibrated as a probability
  confidence: number;
  entities: ClassificationEntities;
  missingRequiredFields: string[];
  requiresClarification: boolean;
  clarificationQuestion: string | null;
  candidateIntents: IntentName[];
  recommendedTool: ToolName | null;
  focus?: RevenueFocus;
  itemSort?: ItemSort;
  itemView?: ItemView;
  groupFilter?: ProductGroupFilter;
  groupView?: GroupView;
  portfolioView?: PortfolioView;
  periodWindow?: PeriodWindow;
  byGroup?: boolean;
  unsupportedTopic?: UnsupportedTopic | null;
  alsoAsked?: FollowUp[];
  researchSubject?: string | null;
  researchNeeds?: ResearchNeeds | null;
  researchSite?: string | null;
  // the source this question needs, whatever the previous turn's intent
  informationSource?: 'warehouse' | 'web' | 'ambiguous' | null;
  researchScope?: 'focused' | 'broad' | null;
  // the rep asked what to ask a customer or how to sell to one, so a trade answer ends on questions for the customer
  asksWhatToAsk?: boolean;
}
