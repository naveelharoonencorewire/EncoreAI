import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable } from '@nestjs/common';
import type { DevEntity } from '@nudge/shared';

// the entity each request reads, held per request; switching between entities is off unless NUDGE_DEV_ENTITIES names two or more

const store = new AsyncLocalStorage<number>();

// readable without an injected service so the cache key can include it, since a key that ignores the entity serves one dataset's answer for another
export function currentEntityId(): number {
  return store.getStore() ?? 0;
}

@Injectable()
export class EntityContext {
  private readonly allowed: DevEntity[];

  constructor(
    readonly defaultEntity: number,
    allowed: DevEntity[] = [],
  ) {
    this.allowed = allowed.filter((e) => Number.isInteger(e.id) && e.id > 0);
  }

  get enabled(): boolean {
    return this.allowed.length > 1;
  }

  get entities(): DevEntity[] {
    return this.enabled ? [...this.allowed] : [];
  }

  // an unknown entity is not an error, it is the default, since a stale tab must never widen what a request can read
  resolve(requested: number | null): number {
    if (requested === null || !this.enabled) return this.defaultEntity;
    return this.allowed.some((e) => e.id === requested) ? requested : this.defaultEntity;
  }

  run<T>(entityId: number, fn: () => T): T {
    return store.run(Number.isInteger(entityId) && entityId > 0 ? entityId : this.defaultEntity, fn);
  }

  get current(): number {
    return store.getStore() ?? this.defaultEntity;
  }
}

export function parseDevEntities(raw: string | undefined): DevEntity[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [id, ...rest] = part.split(':');
      return { id: Number(id.trim()), name: rest.join(':').trim() || `Entity ${id.trim()}`, hasTerritories: false };
    })
    .filter((e) => Number.isInteger(e.id) && e.id > 0);
}
