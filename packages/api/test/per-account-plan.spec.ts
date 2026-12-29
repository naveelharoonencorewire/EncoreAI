import type sql from 'mssql';
import { describe, expect, it } from 'vitest';
import { getGroupPerformance } from '../src/data/sql/group-reads';
import { getCategoryHistory, getItemHistory } from '../src/data/sql/history-reads';
import { getItemsInPeriod, getLapsedItems } from '../src/data/sql/item-reads';
import { getMonthlyByGroup, getOrdersInPeriod } from '../src/data/sql/period-reads';
import { getPeerItemGaps } from '../src/data/sql/pricing-reads';
import { getPeerGroupItems } from '../src/data/sql/recommendation-reads';
import { getReorderPointItems } from '../src/data/sql/whisper-reads';

// a plan cached for an account with little history can take twenty seconds on one with a great deal, so these reads are compiled for each account

const ANCHOR_IN_A_VARIABLE = /^\s*DECLARE @d datetime = \(SELECT MAX\(invoice_dt\) FROM dbo\.MainSlsHist WHERE entity_id = @entityId\);/;

function recorder(): { sent: string[]; scoped: () => Promise<sql.Request> } {
  const sent: string[] = [];
  const request = { input: () => request, query: async (text: string) => (sent.push(text), { recordset: [] }) };
  return { sent, scoped: async () => request as unknown as sql.Request };
}

function compiledEachTime(text: string): void {
  expect(text.trim()).toMatch(/OPTION \(RECOMPILE\)$/);
}

describe('reads whose plan depends on the size of the account', () => {
  it('compiles the reorder point read for each account', async () => {
    const { sent, scoped } = recorder();
    await getReorderPointItems(scoped, 162320);
    expect(sent).toHaveLength(1);
    compiledEachTime(sent[0]);
  });

  it('compiles the lapsed read for each account, with its anchor read once into a variable', async () => {
    const { sent, scoped } = recorder();
    await getLapsedItems(scoped, 162320, 6);
    await getLapsedItems(scoped, 162320, 6, ['Fuses']);
    const reads = sent.filter((text) => text.includes('recent AS'));
    expect(reads).toHaveLength(2);
    for (const text of reads) {
      compiledEachTime(text);
      expect(text).toMatch(ANCHOR_IN_A_VARIABLE);
      expect(text).not.toContain('SELECT d FROM anchor');
    }
  });

  it('compiles the item and category histories for each account', async () => {
    const { sent, scoped } = recorder();
    await getItemHistory(scoped, 162320, 'SQD -VHU362RB', 10);
    await getItemHistory(scoped, 162320, '#658937', 10);
    await getCategoryHistory(scoped, 162320, 'Control', 10);
    expect(sent).toHaveLength(3);
    for (const text of sent) compiledEachTime(text);
  });

  it('compiles the items and orders in a period for each account, with the anchor read once into a variable', async () => {
    const { sent, scoped } = recorder();
    for (const direction of ['top', 'smallest'] as const) await getItemsInPeriod(scoped, 162320, 90, 6, 'sales', direction);
    await getOrdersInPeriod(scoped, 162320, 90);
    const reads = sent.filter((text) => text.includes('dbo.MainSlsHist h') || text.includes('per_order'));
    expect(reads).toHaveLength(3);
    for (const text of reads) {
      compiledEachTime(text);
      expect(text).toMatch(ANCHOR_IN_A_VARIABLE);
    }
  });

  it('compiles the monthly group series and the peer group items for each account', async () => {
    const { sent, scoped } = recorder();
    await getMonthlyByGroup(scoped, 162320);
    await getPeerGroupItems(scoped, 162320, 'Control', 6);
    expect(sent).toHaveLength(2);
    for (const text of sent) compiledEachTime(text);
  });

  it('plans the peer margin gaps and the group performance for no one account, since a plan made for either size is slow on the other', async () => {
    const { sent, scoped } = recorder();
    await getPeerItemGaps(scoped, 162320, 6);
    await getGroupPerformance(scoped, 162320);
    const reads = sent.filter((text) => text.includes('peerGp') || text.includes('dbo.WebCustDiv d'));
    expect(reads).toHaveLength(2);
    for (const text of reads) expect(text.trim()).toMatch(/OPTION \(OPTIMIZE FOR UNKNOWN\)$/);
  });
});
