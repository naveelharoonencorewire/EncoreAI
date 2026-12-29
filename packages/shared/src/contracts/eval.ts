import type { IntentName, ToolName } from '../intents';
import type { MessageOutcome } from './api';

export interface GoldenCase {
  id: string;
  as: string;
  text: string;
  priorTurns?: string[];
  expect: {
    intent?: IntentName;
    tool?: ToolName;
    outcome: MessageOutcome;
    resolvedCustId?: number;
    mustInclude?: string;
    mustNotInclude?: string;
  };
}
