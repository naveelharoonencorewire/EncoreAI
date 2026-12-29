import { currentEntityId } from './entity-context.service';

export function writingTenant(configured: string): string {
  const pinned = currentEntityId();
  return pinned > 0 ? String(pinned) : configured;
}
