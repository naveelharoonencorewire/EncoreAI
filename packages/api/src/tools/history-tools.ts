import type { AccountItemList, ItemRef, MetricFact } from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import type { ItemTotalMatch, ItemTotalRow } from '../data/data-provider';
import { buildItem, stripItemMargin } from '../data/item-facts';
import { metricFact, ROLLING_YEAR } from '../data/metric-format';
import { looksLikeCode, normaliseSpokenCode } from '../resolution/spoken-code';
import { categoriesForWords, categoriesNearWords } from './category-words';
import { itemFromWords } from './item-words';
import { BUNDLE_TTL_MS, CACHE_LABEL, HISTORY_LIMIT, ITEM_TOP_N } from './tool-limits';
import type { HistoryRequest, HistoryResult } from './tool-requests';
import { ToolArea } from './tool-context';

// how much of a code or a kind of product is a total, and it needs something named to total
function asksForTotal(req: HistoryRequest): boolean {
  return (
    req.itemTotal === true && Boolean((req.itemCode ?? '').trim() || (req.itemQuery ?? '').trim() || (req.categories ?? []).length > 0)
  );
}

// the option offered last beside several categories, which totals every one of them
export const ALL_OFFERED = 'All of these';

// the categories offered with the option for all of them, picked exactly as any other option is
function whichCategory(cats: string[]): HistoryResult {
  return { status: 'ambiguous', question: `Which one - ${cats.join(' or ')}, or all of these?`, options: [...cats, ALL_OFFERED] };
}

// a misspelled ask offers the categories it could mean, and a figure is only given once one is picked
function nearCategories(near: string[]): HistoryResult {
  return { status: 'ambiguous', question: `Did you mean ${near.join(' or ')}?`, options: near };
}

// the option offered beside the categories when the word asked starts item codes as well
export const codesStarting = (prefix: string): string => `Item codes starting ${prefix.trim().toUpperCase()}`;

// a pick of that option is asked again as a typed code, which tries the codes before any category
export function prefixPicked(option: string): string | null {
  return /^item codes starting (\S+)$/i.exec(option.trim())?.[1] ?? null;
}

export class HistoryTools extends ToolArea {
  async runHistory(req: HistoryRequest): Promise<HistoryResult> {
    // must mirror buildHistory's precedence exactly or two different questions collide on one cache key and a rep is served the wrong answer
    const mode = req.invoiceNumber
      ? `inv:${req.invoiceNumber}`
      : asksForTotal(req)
        ? // the period's wording is said in the answer ("the year to date, 1 January ..."), so it is part of the key with its days
          `total:${req.itemCode ?? ''}:${req.itemQuery ?? ''}:${(req.categories ?? []).join('|')}:${req.between ? `${req.between.from}..${req.between.to}:${req.between.said}` : 'year'}`
        : req.itemCode
          ? `sku:${req.itemCode}`
          : req.itemQuery
            ? `q:${req.itemQuery}`
            : req.latestInvoice
              ? 'inv:latest'
              : 'none';
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetInvoiceOrSkuHistory',
      customerId: req.customer.custId,
      period: mode,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildHistory(req));
  }

  private async buildHistory(req: HistoryRequest): Promise<HistoryResult> {
    if (!req.scope.allowedCategories.includes('Revenue')) {
      return { status: 'not_found', message: `I don't have order history for ${req.customer.name}.` };
    }
    const custId = req.customer.custId;

    if (req.invoiceNumber) {
      return this.invoiceResult(req, req.invoiceNumber, `invoice ${req.invoiceNumber}`);
    }

    if (asksForTotal(req)) return this.totalFor(req);

    if (req.itemCode) {
      const items = await this.data.getItemHistory(custId, req.itemCode, HISTORY_LIMIT);
      if (items.length === 0) {
        return {
          status: 'not_found',
          message: `I don't have any orders of item ${req.itemCode} for ${req.customer.name}.`,
          namedItems: [{ label: req.itemCode, group: null }],
        };
      }
      return this.okResult(req, `order history for item ${req.itemCode}`, items, [], [{ label: req.itemCode, group: null }]);
    }

    // checked before the latest-invoice fallback, "when did they last order lighting" is an item question
    const query = (req.itemQuery ?? '').trim();

    if (!query && req.latestInvoice) {
      const recent = await this.data.getRecentInvoices(custId, 1);
      const latest = recent[0];
      if (!latest) return { status: 'not_found', message: `I don't have any invoices for ${req.customer.name}.` };
      return this.invoiceResult(req, latest.invoiceNumber, `their last invoice, ${latest.date} (${latest.invoiceNumber})`);
    }

    if (!query) return { status: 'need_input', question: 'Which item or invoice would you like?' };

    // a code only reaches itemCode when the rep says the word "sku", so a query shaped like one is tried as a code before it is treated as words
    if (looksLikeCode(query)) {
      const code = normaliseSpokenCode(query);
      const items = await this.data.getItemHistory(custId, code, HISTORY_LIMIT);
      if (items.length > 0) return this.okResult(req, `order history for item ${code}`, items, [], [{ label: code, group: null }]);
    }

    // item words ("THHN 12 white") are read against the codes this account buys, as a total reads them, before any category
    if (/\s/.test(query) || looksLikeCode(query)) {
      const found = itemFromWords(query, await this.accountCodes(req));
      const codes = !found ? [] : 'choose' in found ? found.choose : found.codes;
      if (codes.length === 1) {
        const items = await this.data.getItemHistory(custId, codes[0], HISTORY_LIMIT);
        if (items.length > 0)
          return this.okResult(req, `order history for item ${codes[0]}`, items, [], [{ label: codes[0], group: null }]);
      } else if (codes.length > 1 && codes.length <= ITEM_TOP_N) {
        return { status: 'ambiguous', question: `Which one - ${codes.join(' or ')}?`, options: codes };
      }
    }

    const named = await this.data.findItemCategories(custId, query);
    const cats = named.length > 0 ? named : categoriesForWords(query, await this.data.getItemCategoryNames(custId));
    if (cats.length === 0) {
      const near = categoriesNearWords(query, await this.data.getItemCategoryNames(custId));
      if (near.length > 0) return nearCategories(near);
      return {
        status: 'not_found',
        message: `I don't have anything matching "${query}" for ${req.customer.name}.`,
        namedItems: looksLikeCode(query) ? [{ label: query, group: null }] : undefined,
      };
    }
    if (cats.length > 1) {
      return { status: 'ambiguous', question: `Which one - ${cats.join(' or ')}?`, options: cats };
    }
    const category = cats[0];
    const [items, taps] = await Promise.all([
      this.data.getCategoryHistory(custId, category, HISTORY_LIMIT),
      this.data.getCategoryItems(custId, category, ITEM_TOP_N),
    ]);
    if (items.length === 0) {
      return { status: 'not_found', message: `I don't have any ${category} orders for ${req.customer.name}.` };
    }
    return this.okResult(req, `${category} order history`, items, taps);
  }

  // an exact code wins, then what the classifier read as a code is taken as the start of one before it is tried as words, and words the other way round
  private async totalFor(req: HistoryRequest): Promise<HistoryResult> {
    const custId = req.customer.custId;
    const typedCode = (req.itemCode ?? '').trim();
    const asked = typedCode || (req.itemQuery ?? '').trim();
    const days = req.between ?? null;
    const totals = (id: number, match: ItemTotalMatch, value: string, limit: number): Promise<ItemTotalRow> =>
      days ? this.data.getItemTotalsBetween(id, match, value, days.from, days.to, limit) : this.data.getItemTotals(id, match, value, limit);
    if ((req.categories ?? []).length > 0) return this.categoriesTotal(req, req.categories ?? [], totals);
    const exact = await totals(custId, 'code', asked, ITEM_TOP_N);
    if (exact.codes > 0) return this.totalResult(req, exact.items[0]?.itemCode ?? asked, exact);

    // words around a code are read against this account's codes before any category ("#12 THHN wire" isn't all copper wire); one word reads below first
    const saidAround = /\s/.test(asked);
    const fromWords = async (): Promise<HistoryResult | null> => {
      const found = itemFromWords(asked, await this.accountCodes(req));
      if (!found) return null;
      if ('choose' in found) return { status: 'ambiguous', question: `Which one - ${found.choose.join(' or ')}?`, options: found.choose };
      const one = found.codes.length === 1 && found.codes[0] === found.ask;
      const row = await totals(custId, one ? 'code' : 'prefix', found.ask, ITEM_TOP_N);
      return row.codes > 0 ? this.totalResult(req, one ? found.ask : `item codes starting ${found.ask}`, row) : null;
    };
    if (saidAround) {
      const found = await fromWords();
      if (found) return found;
    }

    // one letter would match most of their codes, which answers nothing
    const prefixable = asked.length >= 2 && !/\s/.test(asked);
    const prefix = async (): Promise<HistoryResult | null> => {
      if (!prefixable) return null;
      const started = await totals(custId, 'prefix', asked, ITEM_TOP_N);
      return started.codes > 0 ? this.totalResult(req, `item codes starting ${asked.toUpperCase()}`, started) : null;
    };
    const named = async (): Promise<string[]> => categoriesForWords(asked, await this.data.getItemCategoryNames(custId));
    const category = async (cats: string[]): Promise<HistoryResult | null> => {
      if (cats.length > 1) return whichCategory(cats);
      if (cats.length === 0) return null;
      const inCategory = await totals(custId, 'category', cats[0], ITEM_TOP_N);
      return inCategory.codes > 0 ? this.totalResult(req, cats[0], inCategory) : null;
    };
    if (typedCode) {
      const found = (await prefix()) ?? (await category(await named()));
      if (found) return found;
    } else {
      const cats = await named();
      // one word can name a category and start item codes as well, and the two totals can be far apart, so the rep picks
      const started = prefixable && cats.length > 0 ? await totals(custId, 'prefix', asked, 1) : null;
      if (started && started.codes > 0) {
        const codes = codesStarting(asked);
        return {
          status: 'ambiguous',
          question: `Which one - ${[...cats, codes.charAt(0).toLowerCase() + codes.slice(1)].join(' or ')}?`,
          options: [...cats, codes],
        };
      }
      const found = (await category(cats)) ?? (await prefix());
      if (found) return found;
    }
    // a single word read against their codes, then the categories it could be a misspelling of
    const fromCodes = saidAround ? null : await fromWords();
    if (fromCodes) return fromCodes;
    const near = categoriesNearWords(asked, await this.data.getItemCategoryNames(custId));
    if (near.length > 0) return nearCategories(near);
    // never the account's own total, which would answer a question about one item with every item they buy
    return {
      status: 'not_found',
      message: `I don't have anything matching ${asked} in what ${req.customer.name} bought ${days ? `over ${days.said}` : 'in the last 12 months'}.`,
      namedItems: looksLikeCode(asked) ? [{ label: asked, group: null }] : undefined,
    };
  }

  // every code the account buys, which spoken or misheard item words are matched against so they can only land on their own items
  private accountCodes(req: HistoryRequest): Promise<string[]> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'AccountItemCodes',
      customerId: req.customer.custId,
      period: 'codes',
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, async () =>
      (await this.data.getAccountItemCodes(req.customer.custId)).map((r) => r.code),
    );
  }

  // each category is read on its own, and the total is the sum of those reads with each category's own sales listed beside it
  private async categoriesTotal(
    req: HistoryRequest,
    cats: string[],
    totals: (id: number, match: ItemTotalMatch, value: string, limit: number) => Promise<ItemTotalRow>,
  ): Promise<HistoryResult> {
    const rows = await Promise.all(cats.map(async (c) => ({ name: c, row: await totals(req.customer.custId, 'category', c, ITEM_TOP_N) })));
    const served = rows.filter((r) => r.row.codes > 0);
    if (served.length === 0) {
      return { status: 'not_found', message: `I don't have any ${cats.join(', ')} sales for ${req.customer.name}.` };
    }
    const sum = (pick: (row: ItemTotalRow) => number | null): number | null =>
      served.some((r) => pick(r.row) !== null) ? served.reduce((n, r) => n + (pick(r.row) ?? 0), 0) : null;
    const items = served
      .flatMap((r) => r.row.items)
      .sort((a, b) => (b.annualSales ?? 0) - (a.annualSales ?? 0))
      .slice(0, ITEM_TOP_N);
    const row: ItemTotalRow = {
      codes: served.reduce((n, r) => n + r.row.codes, 0),
      sales: sum((r) => r.sales),
      units: sum((r) => r.units),
      items,
    };
    const names = served.map((r) => r.name);
    const covers = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
    const parts = served.flatMap((r) =>
      r.row.sales === null ? [] : [metricFact('item_total_category_sales', r.name, 'money', r.row.sales)],
    );
    return this.totalResult(req, covers, row, parts);
  }

  private async totalResult(req: HistoryRequest, covers: string, row: ItemTotalRow, parts: MetricFact[] = []): Promise<HistoryResult> {
    // one code can be filed under two categories, so a whole code is still listed when it matches more than one row
    const one = row.codes === 1;
    const lone = one ? row.items[0] : undefined;
    const facts: MetricFact[] = [];
    const period = req.between?.said ?? null;
    if (row.sales !== null) facts.push(metricFact('item_total_sales', period ? `Sales over ${period}` : ROLLING_YEAR, 'money', row.sales));
    facts.push(...parts);
    // their item table holds no unit of measure, so units are given for one code and never added up across codes that may be sold in different ones
    if (one && row.units !== null) facts.push(metricFact('item_total_units', 'Units', 'count', row.units));
    // an invoice holding several of the codes is one order, so orders are only counted for a single code
    if (lone?.annualInvoices !== null && lone?.annualInvoices !== undefined) {
      facts.push(metricFact('item_total_orders', 'Orders', 'count', lone.annualInvoices));
    }
    if (!one) facts.push(metricFact('item_total_codes', 'Item codes', 'count', row.codes));
    const priced = req.scope.allowedCategories.includes('Pricing');
    const items = one ? [] : row.items.map(buildItem).map((it) => (priced ? it : stripItemMargin(it)));
    return {
      status: 'total',
      total: {
        customer: req.customer,
        period,
        covers: one && lone?.itemCode ? lone.itemCode : covers,
        group: lone?.productCategory ?? null,
        facts,
        items,
        partial: !one && row.codes > items.length,
        asOf: await this.data.getAsOf(),
      },
    };
  }

  private async invoiceResult(req: HistoryRequest, invoiceNumber: string, title: string): Promise<HistoryResult> {
    const items = await this.data.getInvoiceLines(req.customer.custId, invoiceNumber);
    if (items.length === 0) {
      return { status: 'not_found', message: `I couldn't find invoice ${invoiceNumber} for ${req.customer.name}.` };
    }
    const taps = items.filter((it) => it.code).map((it) => ({ code: it.code as string, name: it.label, label: it.label }));
    return this.okResult(req, title, items, taps);
  }

  private async okResult(
    req: HistoryRequest,
    title: string,
    items: AccountItemList['items'],
    taps: ItemRef[],
    named?: AccountItemList['namedItems'],
  ): Promise<HistoryResult> {
    const asOf = await this.data.getAsOf();
    return {
      status: 'ok',
      list: { customer: req.customer, source: 'MainSlsHist', title, items, asOf, partial: false, ...(named ? { namedItems: named } : {}) },
      taps,
    };
  }
}
