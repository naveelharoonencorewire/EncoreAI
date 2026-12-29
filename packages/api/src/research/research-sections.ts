export const RESEARCH_SECTIONS = [
  'Company overview',
  'Locations and operations',
  'Products and services',
  'Leadership and ownership',
  'News and developments',
  'Licenses and registrations',
  'Other findings',
] as const;

export interface ResearchSection {
  title: string;
  findingIds: number[];
}

// the model only places findings by position, and the claims and sources stay as they were
export function researchSections(raw: unknown, count: number): ResearchSection[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const proposed = (raw as Record<string, unknown>).sections;
  if (!Array.isArray(proposed) || proposed.length === 0 || proposed.length > RESEARCH_SECTIONS.length) return null;
  const seen = new Set<number>();
  const titles = new Set<string>();
  const output: ResearchSection[] = [];
  for (const value of proposed) {
    if (!value || typeof value !== 'object') return null;
    const row = value as Record<string, unknown>;
    if (typeof row.title !== 'string' || !(RESEARCH_SECTIONS as readonly string[]).includes(row.title) || titles.has(row.title))
      return null;
    if (!Array.isArray(row.findingIds) || row.findingIds.length === 0) return null;
    const ids: number[] = [];
    for (const id of row.findingIds) {
      if (typeof id !== 'number' || !Number.isInteger(id) || id < 0 || id >= count || seen.has(id)) return null;
      seen.add(id);
      ids.push(id);
    }
    titles.add(row.title);
    output.push({ title: row.title, findingIds: ids });
  }
  return seen.size === count ? output : null;
}

// without the organizer the findings are sectioned as they are, cautiously
export function fallbackResearchSections(claims: readonly string[]): ResearchSection[] {
  const grouped = new Map<string, number[]>();
  for (const [i, claim] of claims.entries()) {
    const title = /\b(?:licen[sc]\w*|registration|permit\w*|certificat\w*)\b/i.test(claim)
      ? 'Licenses and registrations'
      : /\b(?:services?|electrician|electrical work|installations?|rewiring|repairs?)\b/i.test(claim)
        ? 'Products and services'
        : /\b(?:owner|ownership|founded|family-owned|headquarters|headquartered)\b/i.test(claim)
          ? 'Company overview'
          : /\b(?:address|located|location|serving|facility|head office)\b/i.test(claim)
            ? 'Locations and operations'
            : /\b(?:announc\w*|news|awards?|grant\w*|acqui\w*|renovation|project\w*|opened|expan\w*)\b/i.test(claim)
              ? 'News and developments'
              : 'Other findings';
    grouped.set(title, [...(grouped.get(title) ?? []), i]);
  }
  return [...grouped].map(([title, findingIds]) => ({ title, findingIds }));
}
