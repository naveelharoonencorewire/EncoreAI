import type { ThreadSummary } from './api';

export interface ThreadSearchResult extends ThreadSummary {
  excerpt: string;
}

export interface ThreadSearchPage {
  results: ThreadSearchResult[];
  nextOffset: number | null;
}

export const THREAD_SEARCH_PAGE_SIZE = 20;
export const THREAD_SEARCH_MAX_LENGTH = 200;

// quoted words are one phrase, every other keyword must occur somewhere in the conversation, and no regex or SQL wildcard syntax is read
export function threadSearchTerms(query: string): string[] {
  return [...new Set(Array.from(query.matchAll(/"([^"]+)"|(\S+)/g), (m) => (m[1] ?? m[2]).trim().toLowerCase()).filter(Boolean))];
}

// answers are stored as markdown, and excerpts read as plain text
export function plainSearchText(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
