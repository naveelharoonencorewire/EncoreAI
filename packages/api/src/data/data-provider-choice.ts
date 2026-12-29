import { RoutingDataProvider } from './routing-data.provider';
import type { NudgeDataProvider } from './data-provider';
import type { EntityContext } from './entity-context.service';

export function dataProviderFor(entities: EntityContext, build: (entityId: number) => NudgeDataProvider): NudgeDataProvider {
  // not gated on the dev switch, or a rep signed in to any other distributor has their accounts read against the configured one and gets nothing
  return new RoutingDataProvider(entities, build);
}
