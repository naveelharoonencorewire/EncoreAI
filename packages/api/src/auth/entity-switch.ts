import { Injectable } from '@nestjs/common';
import { maySwitchEntities } from '@nudge/shared';

@Injectable()
export class EntitySwitchPolicy {
  constructor(private readonly domains: readonly string[]) {}

  // unset means nobody, so a deployment that says nothing about this grants nothing
  allows(username: string): boolean {
    return this.domains.length > 0 && maySwitchEntities(username, this.domains);
  }
}

export function domainsFrom(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
}
