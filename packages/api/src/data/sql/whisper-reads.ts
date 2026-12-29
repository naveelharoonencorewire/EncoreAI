import sql from 'mssql';
import type { Whisper, WhisperCategory } from '@nudge/shared';
import type { ReorderPointRow } from '../data-provider';
import { QUOTES_CHANNEL } from '../quotes';
import { fromLedger, REORDER_POINT_CHANNEL, REORDER_WINDOW_DAYS, stillQuiet } from '../reorder-point';
import {
  isServed,
  LARGEST_THIS_MONTH,
  largestThisMonth,
  MONTHLY_GROUP_DROP,
  MONTHLY_MARGIN_DROP,
  servedShortText,
  servedText,
} from '../whisper-period';
import { isoDay, num, ORDER_KEY, rawNum, UNLISTED_GROUP } from './sql-values';
import type { Scoped } from './sql-values';

// the as-of month comes in as a read, so it runs after the guard and an empty category list reads nothing at all
export async function getWhispers(
  scoped: Scoped,
  readAsOf: () => Promise<string>,
  custId: number,
  categories: WhisperCategory[],
): Promise<Whisper[]> {
  if (categories.length === 0) return [];
  const req = (await scoped()).input('custId', sql.Int, custId);
  const params = categories.map((c, i) => {
    req.input(`k${i}`, sql.NVarChar(100), c);
    return `@k${i}`;
  });
  const asOf = await readAsOf();
  const r = await req.query<WhisperRow>(
    `SELECT
         n.SystemCustID        AS custId,
         COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), n.CustomerName) AS customerName,
         n.whisp_typ           AS category,
         n.WhisperChannelID    AS channelId,
         COALESCE(i.Description, n.Description) AS channelDescription,
         n.WhisperText         AS text,
         n.ProductCategory     AS productCategory,
         n.ProductCategory     AS itemRef,
         n.DifferenceInMeasures  AS opportunityGap,
         n.RealisticOpportunity  AS realisticOpportunity,
         n.GoalRevenueImpact     AS revenueImpact,
         n.GoalGrossProfitImpact AS grossProfitImpact,
         n.Id                    AS rowId
       FROM dbo.NudgeWhispers n
       LEFT JOIN dbo.MainCustLst c ON c.entity_id = n.Entity AND c.cust_id = n.SystemCustID
       LEFT JOIN dbo.WhisperChanIndx i ON i.channel_id = n.WhisperChannelID
       WHERE n.Entity = @entityId AND n.SystemCustID = @custId
         AND n.whisp_typ IN (${params.join(',')})
         AND n.WhisperText IS NOT NULL
       ORDER BY n.GoalGrossProfitImpact DESC, n.Id`,
  );
  return withLedgerReorder(
    scoped,
    custId,
    r.recordset.filter((row) => isServed(row.channelId)).map((row) => ({ row, whisper: toWhisper(row, null, null, asOf) })),
  );
}

// their reorder point sentence calls two years of invoice lines a year of orders, so it is rewritten from the ledger or not served at all
async function withLedgerReorder(scoped: Scoped, custId: number, pairs: { row: WhisperRow; whisper: Whisper }[]): Promise<Whisper[]> {
  const flagged = pairs.some((p) => p.row.channelId === REORDER_POINT_CHANNEL) ? await getReorderPointItems(scoped, custId) : [];
  const served = fromLedger(
    pairs.map((p) => ({ whisper: p.whisper, itemRef: p.row.itemRef ?? null })),
    flagged,
  );
  if (!served.some((w) => w.channelId === LARGEST_THIS_MONTH)) return served;
  const month = await monthlyDrops(scoped, custId);
  return served.map((w) =>
    w.channelId === LARGEST_THIS_MONTH
      ? { ...w, text: largestThisMonth(w.text, month), shortText: w.shortText ? largestThisMonth(w.shortText, month) : w.shortText }
      : w,
  );
}

async function monthlyDrops(scoped: Scoped, custId: number): Promise<{ channelId: number; text: string }[]> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<{ channelId: number; text: string | null }>(
    `SELECT WhisperChannelID AS channelId, WhisperText AS text
           FROM dbo.NudgeWhispers
          WHERE Entity = @entityId AND SystemCustID = @custId AND WhisperChannelID IN (${MONTHLY_MARGIN_DROP}, ${MONTHLY_GROUP_DROP})`,
  );
  return r.recordset.filter((row) => row.text).map((row) => ({ channelId: row.channelId, text: String(row.text) }));
}

// compiled for each account, since a plan made for one with few flagged items takes many times longer on one with many
export async function getReorderPointItems(scoped: Scoped, custId: number): Promise<ReorderPointRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('windowDays', sql.Int, REORDER_WINDOW_DAYS)
    .query<Record<string, unknown>>(
      `WITH a AS (SELECT TOP 1 MaxDate AS m FROM dbo.SrcMaxDate WHERE entity_id = @entityId),
              flagged AS (
                SELECT DISTINCT TRY_CAST(ProductCategory AS int) AS product_id FROM dbo.NudgeWhispers
                 WHERE Entity = @entityId AND SystemCustID = @custId AND WhisperChannelID = ${REORDER_POINT_CHANNEL}
              ),
              l AS (
                SELECT h.product_id, COUNT(DISTINCT ${ORDER_KEY}) AS orders, SUM(h.sales_amt) AS sales, MAX(h.invoice_dt) AS lastBought
                  FROM dbo.MainSlsHist h
                 WHERE h.entity_id = @entityId AND h.cust_id = @custId
                   AND h.product_id IN (SELECT product_id FROM flagged)
                   AND h.invoice_dt > DATEADD(day, -@windowDays, (SELECT m FROM a)) AND h.invoice_dt <= (SELECT m FROM a)
                 GROUP BY h.product_id
              )
         SELECT l.product_id AS productId, l.orders, l.sales, l.lastBought, (SELECT m FROM a) AS anchorDt,
                COALESCE(p.code, s.code) AS code, COALESCE(p.grp, s.grp) AS grp
           FROM l
           OUTER APPLY (SELECT MAX(entity_product_id) AS code, MAX(product_grp_1) AS grp FROM dbo.MainProdLst
                         WHERE entity_id = @entityId AND product_id = l.product_id AND entity_product_id IS NOT NULL) p
           OUTER APPLY (SELECT MAX(entity_product_id) AS code, MAX(product_grp_1) AS grp FROM dbo.WebCustbySku
                         WHERE p.code IS NULL AND entity_id = @entityId AND product_id = l.product_id AND entity_product_id IS NOT NULL) s
         OPTION (RECOMPILE)`,
    );
  return stillQuiet(
    r.recordset.flatMap((row) => {
      const lastBought = isoDay(row.lastBought);
      const anchor = isoDay(row.anchorDt);
      if (!lastBought || !anchor) return [];
      const productId = Number(row.productId);
      const code = String(row.code ?? '').trim();
      const named = code ? { code, group: row.grp ? String(row.grp).trim() : null } : { code: `#${productId}`, group: UNLISTED_GROUP };
      return [{ productId, ...named, orders: rawNum(row.orders) ?? 0, sales: rawNum(row.sales), lastBought, anchor }];
    }),
  );
}

export async function getRankedWhispers(
  scoped: Scoped,
  readAsOf: () => Promise<string>,
  custId: number,
  limit: number,
): Promise<Whisper[]> {
  const asOf = await readAsOf();
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('limit', sql.Int, limit)
    .query<WhisperRow & { rank: number; shortText: string | null }>(
      // the largest gross profit first, as every whisper list is ordered, and their own ranking only breaks a tie
      `SELECT TOP (@limit)
           r.cust_id            AS custId,
           c.cust_nm            AS customerName,
           i.whisp_typ          AS category,
           r.Channelid          AS channelId,
           i.Description        AS channelDescription,
           COALESCE(w.whisper, r.shrtwhsp) AS text,
           r.shrtwhsp           AS shortText,
           NULL                 AS productCategory,
           w.prdgrp1_id         AS itemRef,
           NULL                 AS opportunityGap,
           NULL                 AS realisticOpportunity,
           r.totrev_impact      AS revenueImpact,
           r.totgp_impact       AS grossProfitImpact,
           r.Ranking            AS rank
         FROM dbo.WhisperCustRankingsCh5 r
         LEFT JOIN dbo.WhisperCust w      ON w.Whisper_ID = r.Whisper_ID
         LEFT JOIN dbo.WhisperChanIndx i  ON i.channel_id = r.Channelid
         LEFT JOIN dbo.MainCustLst c      ON c.cust_id = r.cust_id
         WHERE r.entity_id = @entityId AND r.cust_id = @custId
           AND i.whisp_typ IS NOT NULL
         ORDER BY r.totgp_impact DESC, r.Ranking, r.Channelid, r.Whisper_ID`,
    );
  return withLedgerReorder(
    scoped,
    custId,
    r.recordset
      .filter((row) => row.text && isServed(row.channelId))
      .map((row) => ({ row, whisper: toWhisper(row, row.rank, row.shortText, asOf) })),
  );
}

// the whisper row's own ProductCategory holds an internal product_id, this table keys on the external ItemCode
export async function getItemCategories(scoped: Scoped, custId: number, codes: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (codes.length === 0) return out;
  const request = (await scoped()).input('custId', sql.Int, custId);
  const names = codes.map((code, i) => {
    request.input(`c${i}`, sql.NVarChar, code);
    return `@c${i}`;
  });
  const r = await request.query<{ code: string; category: string | null }>(
    `SELECT DISTINCT ItemCode AS code, ProductCategory AS category
       FROM dbo.NudgeRevenueItemTable
       WHERE Entity = @entityId AND SystemCustID = @custId AND ItemCode IN (${names.join(', ')})`,
  );
  for (const row of r.recordset) {
    if (row.category) out.set(String(row.code).trim(), row.category.trim());
  }
  return out;
}

interface WhisperRow {
  custId: number;
  customerName: string | null;
  category: string | null;
  channelId: number;
  channelDescription: string | null;
  text: string | null;
  productCategory: string | null;
  itemRef?: string | null;
  opportunityGap: number | null;
  realisticOpportunity: number | null;
  revenueImpact: number | null;
  grossProfitImpact: number | null;
  rowId?: number | null;
}

function toWhisper(row: WhisperRow, rank: number | null, shortText: string | null, asOf: string): Whisper {
  return {
    id: `${row.custId}-${row.channelId}${rank !== null ? `-r${rank}` : ''}${row.channelId === QUOTES_CHANNEL && row.rowId != null ? `-q${row.rowId}` : ''}`,
    custId: row.custId,
    customerName: row.customerName ?? '',
    category: (row.category ?? 'Briefing') as WhisperCategory,
    channelId: row.channelId,
    channelDescription: row.channelDescription ?? `Channel ${row.channelId}`,
    text: servedText(row.channelId, (row.text ?? '').trim()),
    shortText: servedShortText(row.channelId, shortText),
    spokenText: null,
    productCategory: row.productCategory,
    opportunityGap: num(row.opportunityGap),
    realisticOpportunity: num(row.realisticOpportunity),
    revenueImpact: num(row.revenueImpact),
    grossProfitImpact: num(row.grossProfitImpact),
    rank,
    evidence: { asOf, source: rank !== null ? 'WhisperCustRankingsCh5' : 'NudgeWhispers' },
  };
}
