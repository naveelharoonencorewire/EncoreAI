import type { WhisperCategory } from '../intents';

export interface FactOrigin {
  table: string;
  fields: string[];
  category: WhisperCategory;
  requiredCategories?: WhisperCategory[];
  calculation?: string;
  inputs?: Record<string, string | number | null>;
}

export interface SourceColumn {
  id: string;
  label: string;
  width?: number;
}

export interface SourceRow {
  sortValues?: Record<string, string | number | null>;
  id: string;
  cells: Record<string, string | number | null>;
  highlighted?: string[];
}

export interface TableSourceRef {
  location?: SourceLocation;
  id: string;
  title: string;
  table: string;
  asOf: string;
  capturedAt: string;
  rowCount: number;
}

// kept with the saved answer on the server, and only references to it travel with a reply
export interface TableSourceSnapshot extends TableSourceRef {
  tenantId?: string;
  customerId: number;
  categories: WhisperCategory[];
  columns: SourceColumn[];
  rows: SourceRow[];
  partial: boolean;
}

export interface SourceTablePage extends TableSourceRef {
  columns: SourceColumn[];
  rows: SourceRow[];
  offset: number;
  nextOffset: number | null;
  partial: boolean;
}

export interface SourceLocation {
  threadId: string;
  messageId: string;
}
