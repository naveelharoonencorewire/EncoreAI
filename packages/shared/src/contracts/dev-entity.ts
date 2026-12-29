// switching the entity a session reads is a DEVELOPMENT aid for showing two datasets, never a product feature, since one deployment serves one company

export const DEV_ENTITY_HEADER = 'x-nudge-entity';

export interface DevEntity {
  id: number;
  name: string;
  // false where the entity has no rep-sized books, so every login sees the whole company and the scoping demo says nothing
  hasTerritories: boolean;
}

export interface DevEntityList {
  entities: DevEntity[];
  current: number;
  enabled: boolean;
}
