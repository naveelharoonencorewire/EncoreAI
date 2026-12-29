const BIGGEST_CONCERN =
  /\b(?:biggest|main|largest|top|greatest)\s+(?:concern|worry|risk|problem|issue|red\s+flag)\b|\bwhat\s+(?:should|do)\s+I\s+(?:be\s+)?worr(?:y|ied)\s+about\b/i;

export function asksBiggestConcern(text: string): boolean {
  return BIGGEST_CONCERN.test(text);
}

const WHAT_CHANGED = /\b(?:biggest|main|largest|key)\s+changes?\b|\bwhat(?:'s|\s+has|\s+have)?\s+changed\b|\bwhat\s+moved\b/i;

export function asksWhatChanged(text: string): boolean {
  return WHAT_CHANGED.test(text);
}

const OVER_THE_MONTH = /\b(?:last|this|past|the)\s+month\b|\bmonth\s+(?:on|over)\s+month\b/i;

export function asksOverTheLastMonth(text: string): boolean {
  return OVER_THE_MONTH.test(text);
}

const MARGIN_OVER_TIME =
  /\bmargins?\b.*\b(?:over\s+time|changing|chang(?:ed|es)|trend(?:ing)?|month\s+by\s+month|by\s+month|each\s+month|every\s+month)\b|\b(?:trend|change)\s+in\s+(?:their\s+|my\s+)?margins?\b/i;

export function asksMarginOverTime(text: string): boolean {
  return MARGIN_OVER_TIME.test(text);
}
