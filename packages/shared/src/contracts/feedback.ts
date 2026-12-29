// clearing a rating is not the same as saying it was unhelpful
export const FEEDBACK_RATINGS = [1, 0, -1] as const;
export type FeedbackRating = (typeof FEEDBACK_RATINGS)[number];

export function isFeedbackRating(value: unknown): value is FeedbackRating {
  return value === 1 || value === 0 || value === -1;
}

export const FEEDBACK_REASONS = ['the number looks wrong', 'not what I asked', 'not enough detail', 'too long', 'out of date'] as const;
export type FeedbackReason = (typeof FEEDBACK_REASONS)[number];

export function isFeedbackReason(value: unknown): value is FeedbackReason {
  return typeof value === 'string' && (FEEDBACK_REASONS as readonly string[]).includes(value);
}

export interface AnswerFeedbackRequest {
  messageId?: string | null;
  correlationId?: string | null;
  rating: FeedbackRating;
  reason?: FeedbackReason | null;
  comment?: string | null;
}

export const FEEDBACK_COMMENT_LIMIT = 1000;
