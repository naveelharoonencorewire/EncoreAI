// the manufacturers a recommendation may name, taken from what demonstrably sells, so the model's knowledge of brands has no say

export interface ManufacturerShare {
  manufacturer: string;
  sales: number;
  accounts: number;
  items: number;
}

export type ManufacturerPoolSource = 'book' | 'distributor';

export interface ManufacturerPool {
  group: string | null;
  source: ManufacturerPoolSource;
  makers: ManufacturerShare[];
  asOf: string;
}

export const MIN_POOL_MAKERS = 2;
