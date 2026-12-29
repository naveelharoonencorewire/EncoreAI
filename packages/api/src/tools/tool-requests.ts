import type {
  AccountItem,
  AccountItemList,
  AmountBounds,
  BookRange,
  BookWindow,
  CustomerRef,
  GroupView,
  ItemRef,
  ItemSort,
  ItemView,
  MetricFact,
  MonthSpan,
  OrderKind,
  PeriodWindow,
  PermissionScope,
  PortfolioView,
  ProductGroupFilter,
  RevenueFocus,
  ToolName,
  WhisperCategory,
} from '@nudge/shared';

export interface PortfolioRequest {
  scope: PermissionScope;
  view: PortfolioView;
  groupQuery?: string | null;
  otherGroupQuery?: string | null;
  // counting from 1
  startAt?: number | null;
  window?: BookWindow | null;
  range?: BookRange | null;
  amounts?: AmountBounds | null;
  topN?: number | null;
  customerType?: string | null;
}

export interface ToolRequest {
  tool: ToolName;
  customer: CustomerRef;
  category: WhisperCategory | null;
  groupQuery?: string | null;
  ranked?: boolean;
  topN?: number | null;
  startAt?: number | null;
  scope: PermissionScope;
}

export interface RevenueRequest {
  customer: CustomerRef;
  focus: RevenueFocus;
  scope: PermissionScope;
  window?: PeriodWindow | null;
  // the rollup holds two annual columns
  twoYears?: boolean;
  onlyOrderTotals?: boolean;
  orderKinds?: OrderKind[];
  wantsDates?: boolean;
}

export interface MetricRequest {
  customer: CustomerRef;
  scope: PermissionScope;
  window?: PeriodWindow | null;
}

export interface ReturnsRequest {
  customer: CustomerRef;
  scope: PermissionScope;
  window?: PeriodWindow | null;
  // this read really does cut a rolling range and snapping it would answer two months with one
  days?: number | null;
  said?: string | null;
}

export interface ItemRequest {
  customer: CustomerRef;
  scope: PermissionScope;
  sort: ItemSort;
  view?: ItemView;
  window?: PeriodWindow | null;
  between?: BookRange | null;
  // the phrase asked about and every group of theirs holding it
  group?: { said: string; names: string[] } | null;
}

export interface ProductGroupRequest {
  customer: CustomerRef;
  scope: PermissionScope;
  filter: ProductGroupFilter;
}

export interface GroupPerformanceRequest {
  customer: CustomerRef;
  scope: PermissionScope;
  view: GroupView;
  window?: PeriodWindow | null;
  between?: BookRange | null;
  groupQuery?: string | null;
  topN?: number | null;
  detail?: boolean;
  // groups the rep asked to leave out of the list just shown
  leaveOut?: readonly string[];
  // each group's share of the account's sales beside it, asked for by name
  shareOfAccount?: boolean;
}

export interface PeriodRequest {
  customer: CustomerRef;
  scope: PermissionScope;
  window: PeriodWindow;
  span?: MonthSpan | null;
  spanKind?: 'named' | 'year_to_date';
  wantsMargin?: boolean;
  groupQuery?: string | null;
  // a week or a day, which their monthly columns have no grain for
  finerThanAMonth?: string | null;
  grainVariant?: number;
  wantsDates?: boolean;
  byGroup: boolean;
}

export interface HistoryRequest {
  customer: CustomerRef;
  scope: PermissionScope;
  itemCode: string | null;
  invoiceNumber: string | null;
  itemQuery?: string | null;
  latestInvoice?: boolean;
  itemTotal?: boolean;
  // the days a total was asked over, when the rep named a period or a window
  between?: BookRange | null;
  // every category offered, when the rep picked all of them, totalled together
  categories?: string[] | null;
}

// how much of one code, the codes starting with what was typed, or one category, over the last 12 months or the days named
export interface ItemTotal {
  customer: CustomerRef;
  // the days named, said as the answer says them, and null for the last 12 months
  period: string | null;
  // the code, the codes or the category the total is for, as the answer names it
  covers: string;
  // the category of a single code, which is how voice says it
  group: string | null;
  facts: MetricFact[];
  // the largest codes under a total covering several, and none for one code
  items: AccountItem[];
  partial: boolean;
  asOf: string;
}

export type HistoryResult =
  | { status: 'ok'; list: AccountItemList; taps: ItemRef[] }
  | { status: 'total'; total: ItemTotal }
  | { status: 'ambiguous'; question: string; options: string[] }
  | { status: 'not_found'; message: string; namedItems?: { label: string; group: string | null }[] }
  | { status: 'need_input'; question: string };
