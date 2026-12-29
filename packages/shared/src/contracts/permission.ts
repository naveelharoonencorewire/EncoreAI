import type { WhisperCategory } from '../intents';

// pinned at session start, read by the pipeline and never written by the conversation
export interface PermissionScope {
  tenantId: string;
  userId: string;
  displayName: string;
  roles: string[];
  custIds: number[];
  allowedCategories: WhisperCategory[];
  // how many accounts they are assigned, which is not always how many carry figures
  assignedCount?: number;
  unansweredCustIds?: number[];
}
