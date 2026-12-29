import { plainSearchText } from '@nudge/shared';
// the matching words stay in view even when they come late in a long answer
export function searchExcerpt(text: string, terms: readonly string[]): string {
  const plain = plainSearchText(text);
  const positions = terms.map((term) => plain.toLowerCase().indexOf(term)).filter((at) => at >= 0);
  const start = Math.max(0, (positions.length ? Math.min(...positions) : 0) - 60);
  const end = Math.min(plain.length, start + 240);
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`;
}
