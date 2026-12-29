import sql from 'mssql';
import type { WhisperCategory } from '@nudge/shared';
import type { GroupOpportunityRow, PlanWhispers, QuoteRow } from '../data-provider';
import { QUOTES_CHANNEL, quoteAmount, quoteDay } from '../quotes';
import { WALLET_SHARE_CHANNEL, walletShareFigures } from '../wallet-share';
import { mergePlan, planSentence } from '../week-plan-rows';
import { bindIds, ID_BATCH, rawNum } from './sql-values';
import type { Scoped, SqlNum } from './sql-values';

export async function getOpenQuotes(scoped: Scoped, custIds: number[]): Promise<QuoteRow[]> {
  if (custIds.length === 0) return [];
  const out: QuoteRow[] = [];
  for (let start = 0; start < custIds.length; start += ID_BATCH) {
    const req = (await scoped()).input('channel', sql.Int, QUOTES_CHANNEL);
    const ids = bindIds(req, 'p', custIds.slice(start, start + ID_BATCH));
    const r = await req.query<{
      id: number;
      custId: number;
      name: string | null;
      value: SqlNum;
      dated: string | null;
      amount: string | null;
    }>(`
        SELECT n.Id AS id, n.SystemCustID AS custId,
          COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), n.CustomerName) AS name, n.GoalRevenueImpact AS value,
          SUBSTRING(n.WhisperText, NULLIF(CHARINDEX('created on', n.WhisperText), 0), 24) AS dated,
          CASE WHEN n.GoalRevenueImpact IS NULL THEN SUBSTRING(n.WhisperText, NULLIF(CHARINDEX('amount of', n.WhisperText), 0), 40) END AS amount
        FROM dbo.NudgeWhispers n
        LEFT JOIN dbo.MainCustLst c ON c.entity_id = n.Entity AND c.cust_id = n.SystemCustID
        WHERE n.Entity = @entityId AND n.whisp_typ = 'Quotes' AND n.WhisperChannelID = @channel
          AND n.SystemCustID IN (${ids.join(',')}) AND n.WhisperText IS NOT NULL
        ORDER BY n.Id`);
    for (const row of r.recordset) {
      const text = [row.amount, row.dated].filter(Boolean).join(' ').trim();
      out.push({
        id: row.id,
        custId: row.custId,
        name: String(row.name ?? '').trim() || 'Not stated',
        value: rawNum(row.value) ?? quoteAmount(text),
        quotedOn: quoteDay(text),
        text,
      });
    }
  }
  return out;
}

export async function listOpportunityGroups(scoped: Scoped): Promise<string[]> {
  const r = await (await scoped()).input('channel', sql.Int, WALLET_SHARE_CHANNEL).query<{ category: string | null }>(
    `SELECT DISTINCT n.ProductCategory AS category FROM dbo.NudgeWhispers n
         WHERE n.Entity = @entityId AND n.WhisperChannelID = @channel AND n.ProductCategory IS NOT NULL`,
  );
  return r.recordset.map((row) => String(row.category ?? '').trim()).filter(Boolean);
}

export async function getGroupOpportunities(scoped: Scoped, custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]> {
  if (custIds.length === 0 || categories.length === 0) return [];
  const out: GroupOpportunityRow[] = [];
  // the category names share the request's parameter limit with the ids
  const step = Math.max(1, ID_BATCH - categories.length);
  for (let start = 0; start < custIds.length; start += step) {
    const req = (await scoped()).input('channel', sql.Int, WALLET_SHARE_CHANNEL);
    const ids = bindIds(req, 'p', custIds.slice(start, start + step));
    const groups = categories.map((c, i) => {
      req.input(`g${i}`, sql.NVarChar(200), c);
      return `@g${i}`;
    });
    // the two figures are cut from the sentence in the database, since reading every sentence whole took most of a minute at the largest distributor
    const r = await req.query<{
      custId: number;
      name: string | null;
      category: string | null;
      gp: SqlNum;
      realistic: SqlNum;
      boughtSaid: string | null;
      couldSaid: string | null;
    }>(`
        SELECT n.SystemCustID AS custId,
          COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), n.CustomerName) AS name, n.ProductCategory AS category,
          n.GoalGrossProfitImpact AS gp, n.RealisticOpportunity AS realistic,
          CASE WHEN CHARINDEX('purchased $', n.WhisperText) > 0
            THEN SUBSTRING(n.WhisperText, CHARINDEX('purchased $', n.WhisperText), 40) END AS boughtSaid,
          CASE WHEN CHARINDEX('potentially buy $', n.WhisperText) > 0
            THEN SUBSTRING(n.WhisperText, CHARINDEX('potentially buy $', n.WhisperText), 44) END AS couldSaid
        FROM dbo.NudgeWhispers n
        LEFT JOIN dbo.MainCustLst c ON c.entity_id = n.Entity AND c.cust_id = n.SystemCustID
        WHERE n.Entity = @entityId AND n.WhisperChannelID = @channel AND n.SystemCustID IN (${ids.join(',')})
          AND n.ProductCategory IN (${groups.join(',')}) AND n.WhisperText IS NOT NULL
        ORDER BY n.SystemCustID, n.ProductCategory, n.Id`);
    for (const row of r.recordset) {
      const category = String(row.category ?? '').trim();
      if (!category) continue;
      out.push({
        custId: row.custId,
        name: String(row.name ?? '').trim() || 'Not stated',
        category,
        grossProfit: rawNum(row.gp),
        realistic: rawNum(row.realistic),
        ...walletShareFigures(`${row.boughtSaid ?? ''} ${row.couldSaid ?? ''}`),
      });
    }
  }
  return out;
}

export async function getPlanWhispers(
  scoped: Scoped,
  custIds: number[],
  categories: WhisperCategory[],
  fromRanking: boolean,
  limit: number,
): Promise<PlanWhispers> {
  if (custIds.length === 0 || categories.length === 0) return { rows: [], total: 0 };
  const batches: PlanWhispers[] = [];
  for (let start = 0; start < custIds.length; start += ID_BATCH) {
    const bind = async (): Promise<{ req: sql.Request; ids: string; kinds: string }> => {
      const req = (await scoped()).input('limit', sql.Int, limit);
      const ids = bindIds(req, 'p', custIds.slice(start, start + ID_BATCH));
      const kinds = categories.map((c, i) => {
        req.input(`k${i}`, sql.NVarChar(100), c);
        return `@k${i}`;
      });
      return { req, ids: ids.join(','), kinds: kinds.join(',') };
    };
    const top = await bind();
    const counted = await bind();
    // their ranking table holds no product field
    const [r, n] = fromRanking
      ? await Promise.all([
          top.req.query<PlanSqlRow>(`
              SELECT TOP (@limit) r.cust_id AS custId, c.cust_nm AS name, i.whisp_typ AS category, r.Channelid AS channelId,
                i.Description AS channel, NULL AS product, LEFT(COALESCE(w.whisper, r.shrtwhsp), 600) AS said,
                r.totgp_impact AS gp, r.totrev_impact AS revenue
              FROM dbo.WhisperCustRankingsCh5 r
              LEFT JOIN dbo.WhisperCust w      ON w.Whisper_ID = r.Whisper_ID
              LEFT JOIN dbo.WhisperChanIndx i  ON i.channel_id = r.Channelid
              LEFT JOIN dbo.MainCustLst c      ON c.cust_id = r.cust_id
              WHERE r.entity_id = @entityId AND r.cust_id IN (${top.ids}) AND i.whisp_typ IN (${top.kinds})
                AND (r.totgp_impact > 0 OR r.totrev_impact > 0)
              ORDER BY r.totgp_impact DESC, r.Ranking, r.cust_id, r.Channelid, r.Whisper_ID`),
          counted.req.query<{ n: number }>(`
              SELECT COUNT(*) AS n FROM dbo.WhisperCustRankingsCh5 r
              JOIN dbo.WhisperChanIndx i ON i.channel_id = r.Channelid
              WHERE r.entity_id = @entityId AND r.cust_id IN (${counted.ids}) AND i.whisp_typ IN (${counted.kinds})
                AND (r.totgp_impact > 0 OR r.totrev_impact > 0)`),
        ])
      : await Promise.all([
          top.req.query<PlanSqlRow>(`
              SELECT TOP (@limit) n.SystemCustID AS custId,
                COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), n.CustomerName) AS name, n.whisp_typ AS category,
                n.WhisperChannelID AS channelId, COALESCE(i.Description, n.Description) AS channel, n.ProductCategory AS product,
                LEFT(n.WhisperText, 600) AS said, n.GoalGrossProfitImpact AS gp, n.GoalRevenueImpact AS revenue
              FROM dbo.NudgeWhispers n
              LEFT JOIN dbo.MainCustLst c ON c.entity_id = n.Entity AND c.cust_id = n.SystemCustID
              LEFT JOIN dbo.WhisperChanIndx i ON i.channel_id = n.WhisperChannelID
              WHERE n.Entity = @entityId AND n.SystemCustID IN (${top.ids}) AND n.whisp_typ IN (${top.kinds})
                AND n.WhisperText IS NOT NULL AND (n.GoalGrossProfitImpact > 0 OR n.GoalRevenueImpact > 0)
              ORDER BY n.GoalGrossProfitImpact DESC, n.Id`),
          counted.req.query<{ n: number }>(`
              SELECT COUNT(*) AS n FROM dbo.NudgeWhispers n
              WHERE n.Entity = @entityId AND n.SystemCustID IN (${counted.ids}) AND n.whisp_typ IN (${counted.kinds})
                AND n.WhisperText IS NOT NULL AND (n.GoalGrossProfitImpact > 0 OR n.GoalRevenueImpact > 0)`),
        ]);
    batches.push({
      rows: r.recordset.map((row) => ({
        custId: row.custId,
        name: String(row.name ?? '').trim() || 'Not stated',
        category: String(row.category ?? ''),
        channelId: row.channelId,
        channel: row.channel ? String(row.channel).trim() : null,
        product: row.product ? String(row.product).trim() : null,
        said: planSentence(row.channelId, row.said),
        grossProfit: rawNum(row.gp),
        revenue: rawNum(row.revenue),
      })),
      total: Number(n.recordset[0]?.n ?? 0),
    });
  }
  return mergePlan(batches, limit);
}

interface PlanSqlRow {
  custId: number;
  name: string | null;
  category: string | null;
  channelId: number;
  channel: string | null;
  product: string | null;
  said: string | null;
  gp: SqlNum;
  revenue: SqlNum;
}
