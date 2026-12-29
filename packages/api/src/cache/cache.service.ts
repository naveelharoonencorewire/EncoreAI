import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { PermissionScope } from '@nudge/shared';
import { currentEntityId } from '../data/entity-context.service';

interface Entry {
  value: unknown;
  expiresAt: number;
}

export const MAX_CACHE_ENTRIES = 10_000;
export const CACHE_SWEEP_MS = 60 * 1000;

@Injectable()
export class CacheService {
  now: () => number = () => Date.now();
  maxEntries = MAX_CACHE_ENTRIES;
  // in least recently used order, since a key is moved to the end each time it is read or written
  private readonly store = new Map<string, Entry>();
  private sweptAt = 0;

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    this.store.delete(key);
    if (entry.expiresAt <= this.now()) return undefined;
    this.store.set(key, entry);
    return entry.value as T;
  }

  set(key: string, value: unknown, ttlMs: number): void {
    this.store.delete(key);
    this.store.set(key, { value, expiresAt: this.now() + ttlMs });
    this.trim();
  }

  // a key asked once is never read again to find it expired, so expiries are swept on a write, at most once a minute since each key has its own
  private trim(): void {
    const now = this.now();
    if (now - this.sweptAt >= CACHE_SWEEP_MS) {
      this.sweptAt = now;
      for (const [key, entry] of this.store) if (entry.expiresAt <= now) this.store.delete(key);
    }
    for (const key of this.store.keys()) {
      if (this.store.size <= this.maxEntries) break;
      this.store.delete(key);
    }
  }

  async getOrSet<T>(key: string, ttlMs: number, load: () => Promise<T> | T): Promise<T> {
    const hit = this.get<T>(key);
    if (hit !== undefined) return hit;
    const value = await load();
    this.set(key, value, ttlMs);
    return value;
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

// two users with different access get different keys, so a narrower scope never hits a broader one's data
export function scopeHash(scope: PermissionScope): string {
  const canonical = JSON.stringify({
    t: scope.tenantId,
    r: [...scope.roles].sort(),
    c: [...scope.custIds].sort((a, b) => a - b),
    // the dormant accounts are read by the stopped and one-order lists and the resolver, so two reps sharing a live book but not those must not share a key
    u: [...(scope.unansweredCustIds ?? [])].sort((a, b) => a - b),
    f: [...scope.allowedCategories].sort(),
  });
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

export function dataCacheKey(parts: {
  scope: PermissionScope;
  tool: string;
  customerId: number;
  period: string;
  dataVersion: string;
}): string {
  return [
    parts.scope.tenantId,
    // the dataset the request is reading, or a switch serves the previous entity's answer for the same question
    currentEntityId(),
    scopeHash(parts.scope),
    parts.tool,
    parts.customerId,
    parts.period,
    parts.dataVersion,
  ].join('|');
}
