export const NUDGE_APP_TABLES = {
  threads: 'Nudge_ConversationThreads',
  messages: 'Nudge_ConversationMessages',
  messageParts: 'Nudge_ConversationMessageParts',
  interactionLog: 'Nudge_InteractionLog',
  researchFindings: 'Nudge_ResearchFindings',
  answerFeedback: 'Nudge_AnswerFeedback',
  voiceSessions: 'Nudge_VoiceSessions',
} as const;

export type AppTable = keyof typeof NUDGE_APP_TABLES;

// schema-qualified and bracketed, so a renamed table with a space still works
export function qualified(table: AppTable): string {
  return `[dbo].[${NUDGE_APP_TABLES[table]}]`;
}

export const APP_TABLE_LIST: readonly string[] = Object.values(NUDGE_APP_TABLES);
