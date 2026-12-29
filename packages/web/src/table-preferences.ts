import type { SourceColumn } from '@nudge/shared';

export interface TablePreferences {
  freeze: number;
  widths: Record<string, number>;
}

// the decoded claims only keep one user's layout apart from another's, and every source read is checked on the server
export function tablePreferencesOwner(token: string): string {
  try {
    const payload = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload));
    if (Number.isInteger(claims.userId) && Number.isInteger(claims.entityId)) return `${claims.entityId}:${claims.userId}`;
  } catch {
    // an opaque or demo token keeps its preferences on the device, never under the token itself
  }
  return 'device';
}

export function readTablePreferences(key: string, columns: SourceColumn[]): TablePreferences {
  const fallback: TablePreferences = { freeze: 1, widths: Object.fromEntries(columns.map((c) => [c.id, c.width ?? 180])) };
  try {
    const saved = JSON.parse(localStorage.getItem(`nudge:table:${key}`) ?? 'null') as Partial<TablePreferences> | null;
    if (!saved) return fallback;
    return {
      freeze:
        typeof saved.freeze === 'number' && Number.isInteger(saved.freeze)
          ? Math.max(0, Math.min(saved.freeze, Math.max(0, columns.length - 1)))
          : 1,
      widths: Object.fromEntries(
        columns.map((c) => {
          const width = saved.widths?.[c.id];
          return [c.id, typeof width === 'number' && Number.isFinite(width) ? Math.max(96, Math.min(600, width)) : (c.width ?? 180)];
        }),
      ),
    };
  } catch {
    return fallback;
  }
}

export function saveTablePreferences(key: string, preferences: TablePreferences): void {
  try {
    localStorage.setItem(`nudge:table:${key}`, JSON.stringify(preferences));
  } catch {
    // a browser that refuses storage still shows the table, only without the saved layout
  }
}
