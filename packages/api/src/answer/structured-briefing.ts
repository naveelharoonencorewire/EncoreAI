import type { GeneratedAnswer, Whisper, WhisperBundle } from '@nudge/shared';
import { extractNumbers, ValidationService } from '../validation/validation.service';

// on unless set off, which gives back the ranked briefing
export function briefingSectionsOn(): boolean {
  return process.env.NUDGE_BRIEFING_SECTIONS !== 'off';
}

export const BRIEFING_SECTIONS = [
  'Account snapshot',
  'Sales and activity',
  'Growth opportunities',
  'Product mix',
  'Margin and pricing',
  'Orders and operations',
  'Other insights',
] as const;

const sections = new Set<string>(BRIEFING_SECTIONS);

function plainSourceLanguage(text: string): string {
  return text.replace(/\bthe (?:data whispers )?engine (?:suggests|indicates)\b/gi, 'The data suggests');
}

// the model only assigns the supplied rows to sections, and the code writes the markdown and refuses an unknown id, a missing row or a figure from another row
export function structuredBriefing(raw: unknown, bundle: WhisperBundle): GeneratedAnswer | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (
    typeof value.spoken !== 'string' ||
    !value.spoken.trim() ||
    !Array.isArray(value.items) ||
    value.items.length !== bundle.whispers.length
  )
    return null;
  const rows = new Map(bundle.whispers.map((w) => [w.id, w]));
  if (rows.size !== bundle.whispers.length) return null;
  const used = new Set<string>();
  const validator = new ValidationService();
  const groups = new Map<string, string[]>();
  const claims: string[] = [];
  for (const item of value.items) {
    if (!item || typeof item !== 'object') return null;
    const row = item as Record<string, unknown>;
    if (typeof row.section !== 'string' || !sections.has(row.section)) return null;
    if (typeof row.text !== 'string' || !row.text.trim() || /[\r\n]/.test(row.text) || row.text.length > 2000) return null;
    if (typeof row.evidenceId !== 'string' || !rows.has(row.evidenceId) || used.has(row.evidenceId)) return null;
    const evidence = [rows.get(row.evidenceId)!];
    const text = plainSourceLanguage(row.text.trim().replace(/^[-*]\s+/, ''));
    const candidate = { spoken: '', written: `${bundle.customer.name}. ${text}`, factualClaims: [], suggestedTalkingPoints: [] };
    if (!validator.validate(candidate, { ...bundle, whispers: evidence }).ok) return null;
    const figures = new Set(extractNumbers(text));
    if (extractNumbers(evidence[0].text).some((number) => !figures.has(number))) return null;
    used.add(row.evidenceId);
    groups.set(row.section, [...(groups.get(row.section) ?? []), text]);
    claims.push(text);
  }
  if (bundle.whispers.some((w) => !used.has(w.id))) return null;
  const written = [`## ${bundle.customer.name}`];
  for (const [title, items] of groups) written.push('', `### ${title}`, ...items.map((text) => `- ${text}`));
  return {
    spoken: plainSourceLanguage(value.spoken.trim()),
    written: written.join('\n'),
    factualClaims: claims,
    suggestedTalkingPoints: [],
  };
}

function titleFor(w: Whisper): string {
  if (w.category === 'Briefing') {
    switch (w.channelId) {
      case 701:
        return 'Account snapshot';
      case 702:
        return 'Orders and operations';
      case 703:
      case 708:
        return 'Growth opportunities';
      case 704:
      case 705:
        return 'Product mix';
      case 706:
        return 'Orders and operations';
      case 707:
        return 'Margin and pricing';
    }
  }
  switch (w.category) {
    case 'Revenue':
      return 'Growth opportunities';
    case 'Pricing':
      return 'Margin and pricing';
    case 'Operations':
      return 'Orders and operations';
    case 'Trending':
    case 'Monthly':
      return 'Sales and activity';
    case 'Inventory':
      return 'Product mix';
    default:
      return 'Other insights';
  }
}

// without the model every row is kept, grouped into sections in the order they first appear
export function structuredBriefingFallback(bundle: WhisperBundle): GeneratedAnswer {
  const groups = new Map<string, Whisper[]>();
  for (const w of bundle.whispers) {
    const title = titleFor(w);
    groups.set(title, [...(groups.get(title) ?? []), w]);
  }
  const written = [`## ${bundle.customer.name}`];
  for (const [title, rows] of groups) written.push('', `### ${title}`, ...rows.map((w) => `- ${plainSourceLanguage(w.text)}`));
  return {
    spoken: plainSourceLanguage(
      `${bundle.customer.name}. ${bundle.whispers
        .slice(0, 3)
        .map((w) => w.spokenText ?? w.shortText ?? w.text)
        .join(' ')}`.trim(),
    ),
    written: written.join('\n'),
    factualClaims: bundle.whispers.map((w) => w.text),
    suggestedTalkingPoints: [],
  };
}
