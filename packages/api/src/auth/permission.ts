import { WHISPER_CATEGORIES } from '@nudge/shared';
import type { PermissionScope, WhisperCategory } from '@nudge/shared';

const ALL_CATEGORIES: WhisperCategory[] = [...WHISPER_CATEGORIES];

const USERS: Record<string, PermissionScope> = {
  // field sales, two accounts and no Pricing feed so margin talk is hidden
  priya: {
    tenantId: '1001',
    userId: 'u-priya',
    displayName: 'Priya (field sales)',
    roles: ['rep'],
    custIds: [1, 165],
    allowedCategories: ['Revenue', 'Operations', 'Trending', 'Monthly', 'Briefing', 'Inventory'],
  },
  marcus: {
    tenantId: '1001',
    userId: 'u-marcus',
    displayName: 'Marcus (account manager)',
    roles: ['account_manager'],
    custIds: [1, 165],
    allowedCategories: ALL_CATEGORIES,
  },
  dana: {
    tenantId: '1001',
    userId: 'u-dana',
    displayName: 'Dana (sales leader)',
    roles: ['leader'],
    custIds: [1, 165, 184],
    allowedCategories: ALL_CATEGORIES,
  },
};

export const MOCK_USERS = Object.keys(USERS);

export const DEMO_REP_MAPPING: Record<string, number> = {
  priya: 10010071,
  marcus: 10010071, // same territory, so the only difference is the Pricing feed
  dana: 10010075,
};

// every rep with a real book has every feed on, so the priya login stays narrower than its record or nothing here would exercise the category gate at all
export const DEMO_CATEGORY_LIMIT: Record<string, WhisperCategory[] | undefined> = {
  priya: ['Revenue', 'Operations', 'Trending', 'Monthly', 'Briefing', 'Inventory', 'Quotes'],
  marcus: undefined,
  dana: undefined,
};

interface LoadedTerritory {
  custIds: number[];
  categories: WhisperCategory[];
  assigned: number;
  unanswered: number[];
}

const TERRITORY_BY_ENTITY = new Map<number, Map<string, LoadedTerritory>>();

// leaving the hand-made list alone if the load fails, so a database blip degrades the scope and never empties it
export function applyRealTerritory(
  login: string,
  custIds: number[],
  entityId?: number,
  categories?: WhisperCategory[],
  assigned?: number,
  unanswered?: number[],
): boolean {
  const user = USERS[login];
  if (!user || custIds.length === 0) return false;
  if (entityId !== undefined) {
    const forEntity = TERRITORY_BY_ENTITY.get(entityId) ?? new Map<string, LoadedTerritory>();
    forEntity.set(login, {
      custIds,
      categories: categories ?? [...user.allowedCategories],
      assigned: assigned ?? custIds.length,
      unanswered: unanswered ?? [],
    });
    TERRITORY_BY_ENTITY.set(entityId, forEntity);
    return true;
  }
  user.custIds = custIds;
  if (categories) user.allowedCategories = categories;
  return true;
}

export function hasTerritoriesFor(entityId: number): boolean {
  return (TERRITORY_BY_ENTITY.get(entityId)?.size ?? 0) > 0;
}

export function scopeFromToken(token: string | undefined, entityId?: number): PermissionScope {
  const key = (token ?? '')
    .replace(/^Bearer\s+/i, '')
    .trim()
    .toLowerCase();
  const user = USERS[key];
  if (!user) {
    return { tenantId: '1001', userId: 'anon', displayName: 'Unknown', roles: [], custIds: [], allowedCategories: [] };
  }
  // an entity with no loaded territory keeps the login's own list, since an empty one would look identical to a rep with no accounts
  const loaded = entityId === undefined ? undefined : TERRITORY_BY_ENTITY.get(entityId)?.get(key);
  return loaded
    ? {
        ...user,
        // the entity the territory was loaded for, not the one the offline login was written with, since that one picks the seller domain and keys the cache
        tenantId: String(entityId),
        custIds: loaded.custIds,
        allowedCategories: loaded.categories,
        assignedCount: loaded.assigned,
        unansweredCustIds: loaded.unanswered,
      }
    : user;
}
