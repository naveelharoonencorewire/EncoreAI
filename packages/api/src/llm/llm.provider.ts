import type {
  Install,
  AboutPick,
  WorkReading,
  SubjectInput,
  SubjectReading,
  ApplicationChoice,
  ProductLine,
  CallPrepDraft,
  ComparisonPick,
  ComparisonPoint,
  MissingLinePick,
  ProductTypePick,
  Classification,
  ConversationState,
  GeneratedAnswer,
  IncentiveProgram,
  IndustryDraft,
  MemoryNoteInput,
  MemoryReading,
  QuotedSaving,
  RecommendationBundle,
  RecommendationDraft,
  SourceLink,
  WhisperBundle,
} from '@nudge/shared';
import type { ReplyReading, ReplyReadingInput } from '../classification/reply-reading';

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

export interface ClassifyInput {
  text: string;
  state: ConversationState | null;
}

export interface GenerateInput {
  bundle: WhisperBundle;
  // model tiering, where true picks the fast model and false the stronger one
  expedited: boolean;
  // what came before in the conversation, with no figure in it, for wording only
  context?: readonly string[];
  // the rep's question, given only for a focused answer, which answers it from the few whispers that bear on it and leaves the rest of the page out
  question?: string;
}

export interface LlmProvider {
  classify(input: ClassifyInput): Promise<Classification>;
  generate(input: GenerateInput): Promise<GeneratedAnswer>;
  organizeResearch?(input: { question: string; subject: string; findings: readonly string[] }): Promise<unknown>;
  industry(question: string, customerQuestions?: boolean): Promise<IndustryDraft>;
  recommend(input: RecommendInput): Promise<RecommendationDraft>;
  lineForApplication(input: ApplicationInput): Promise<ApplicationChoice>;
  callPrep?(input: CallPrepInput): Promise<CallPrepDraft>;
  comparisonPick?(input: ComparisonPickInput): Promise<ComparisonPick | null>;
  productTypes?(input: ProductTypesInput): Promise<ProductTypePick[]>;
  missingLines?(input: MissingLinesInput): Promise<MissingLinePick[]>;
  standalone?(input: StandaloneInput): Promise<string>;
  lineForProduct?(input: ApplicationInput): Promise<ProductLine | null>;
  pickAbout?(question: string): Promise<AboutPick | null>;
  workReading?(input: StandaloneInput): Promise<WorkReading | null>;
  subjectReading?(input: SubjectInput): Promise<SubjectReading | null>;
  // a bare string is a note with no job read, which is what a provider that never reads the job hands back
  memoryNote?(input: MemoryNoteInput): Promise<string | MemoryReading>;
  // the saving a kind of job typically gives, from the model's own knowledge, as a range of percentages
  savingEstimate?(job: string): Promise<{ low: number; high: number } | null>;
  // the saving range a searched text gives, as a passage code finds in the text and parses
  savingQuote?(input: { job: string; searched: string; sources: readonly SourceLink[] }): Promise<QuotedSaving | null>;
  // the incentive programs a searched text names, each a set of passages code finds in the text
  incentiveQuote?(input: { job: string; searched: string; sources: readonly SourceLink[] }): Promise<IncentiveProgram[] | null>;
  // what a searched text says about the incumbent maker and the one proposed, each a passage code finds in the text
  comparisonQuote?(input: {
    incumbent: string;
    proposing: string | null;
    searched: string;
    sources: readonly SourceLink[];
  }): Promise<ComparisonPoint[] | null>;
  respell?(input: RespellInput): Promise<string>;
  // the accounts on the list a loosely typed name could mean, each written as listed
  nearAccounts?(input: NearAccountsInput): Promise<string[]>;
  condense?(said: string): Promise<string>;
  // which option offered a free reply picks, and whether it asks the period of the answer just given
  replyReading?(input: ReplyReadingInput): Promise<ReplyReading>;
}

export interface NearAccountsInput {
  typed: string;
  names: readonly string[];
}

export interface RespellInput {
  text: string;
  // the words the published list doesn't hold, the only ones a correction may change
  unknown: readonly string[];
}

export interface StandaloneInput {
  question: string;
  // oldest first, with every account name already taken out
  earlier: readonly string[];
}

export interface MissingLinesInput {
  customer: string;
  customerType: string | null;
  question: string;
  bought: readonly string[];
  gaps: readonly string[];
}

export interface CallPrepInput {
  customer: string;
  question: string;
  facts: readonly string[];
  how?: boolean;
  objection?: boolean;
}

export interface ComparisonPickInput {
  question: string;
  accounts: readonly { name: string; facts: readonly string[] }[];
}

export interface ProductTypesInput {
  customer: string;
  question: string;
  findings: readonly string[];
  bought: readonly string[];
  gaps: readonly string[];
}

export interface ApplicationInput {
  question: string;
  offered: readonly string[];
}

export interface RecommendInput {
  bundle: RecommendationBundle;
  question: string;
  context?: readonly string[];
  // what the rep said the job puts in, which the answer's own opening sentence leads with
  installs?: readonly Install[] | null;
  // the line the visit brief picks from the figures, the sentence the answer opens with and the brief's reason, given when no install is named
  lead?: { name: string; opening: string; why: string } | null;
}
