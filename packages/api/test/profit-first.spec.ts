import { describe, it, expect } from 'vitest';
import type { Whisper } from '@nudge/shared';
import { leadsWithMargin, marginIsExtreme, profitFirst, profitLead } from '../src/tools/profit-first';

function row(channelId: number, text: string): Whisper {
  return {
    id: String(channelId),
    custId: 372,
    customerName: 'Hidalgo Innovations',
    category: 'Briefing',
    channelId,
    channelDescription: `Channel ${channelId}`,
    text,
    shortText: null,
    spokenText: null,
    productCategory: null,
    opportunityGap: null,
    realisticOpportunity: null,
    revenueImpact: null,
    grossProfitImpact: null,
  } as Whisper;
}

// Hidalgo's own rows, in the engine's order
const SALES = row(
  701,
  'This account has purchases of $5,046,510 over the last 12 months, which is DOWN from sales of $5,311,818 from the previous year.',
);
const MIX = row(702, "Their sales were 0% stock orders and 100% drop shipments. They've purchased 34 different items in stock orders.");
const LINES = row(703, 'Currently they buy 3 of the 19 product lines we offer that align with their customer type.');
const SMALL = row(
  706,
  'They have placed 87 single item or low dollar orders, which is 94% of their total orders. These order types can be costly to support.',
);
const PROFIT = row(
  707,
  'Over the past year their gross profit average was 0%, which is lower than our average of 15% for this type of customer.',
);

describe('a briefing leads with the profit problem only where the margin is extreme', () => {
  it('reads the margin against the type average', () => {
    expect(marginIsExtreme(PROFIT.text)).toBe(true);
    expect(
      marginIsExtreme(
        'Over the past year their gross profit average was 12%, which is lower than our average of 15% for this type of customer.',
      ),
    ).toBe(false);
    expect(
      marginIsExtreme(
        'Over the past year their gross profit average was 22%, which is higher than our average of 21% for this type of customer.',
      ),
    ).toBe(false);
  });

  it('puts the margin first and the drop-ship and small-order rows straight after it for Hidalgo', () => {
    const out = profitFirst([SALES, MIX, LINES, SMALL, PROFIT]).map((w) => w.channelId);
    expect(out).toEqual([707, 702, 706, 701, 703]);
  });

  it('leaves the engine order alone for an ordinary margin', () => {
    const fine = row(
      707,
      'Over the past year their gross profit average was 20%, which is lower than our average of 21% for this type of customer.',
    );
    expect(profitFirst([SALES, MIX, LINES, SMALL, fine]).map((w) => w.channelId)).toEqual([701, 702, 703, 706, 707]);
  });

  it('knows a written answer that leads with the margin from one that opens with sales', () => {
    const lead = profitLead(profitFirst([SALES, MIX, LINES, SMALL, PROFIT]));
    expect(lead?.channelId).toBe(707);
    expect(profitLead([SALES, PROFIT])).toBeNull();
    expect(
      leadsWithMargin(
        'Hidalgo Innovations needs a margin conversation.\n- Their gross profit was 0% over the past year, against 15% for their type\n- 100% drop shipments',
        lead!,
      ),
    ).toBe(true);
    expect(
      leadsWithMargin(
        'Hidalgo Innovations is the one to focus on.\n- $5,046,510 over the last 12 months\n- Gross profit 0% against 15%',
        lead!,
      ),
    ).toBe(false);
    // 100% holds a 0% inside it, which must not read as the margin
    expect(leadsWithMargin('Lead.\n- 100% drop shipments against 15% for their type', lead!)).toBe(false);
  });

  it('leads with the margin alone when the shares are ordinary', () => {
    const mixed = row(702, 'Their sales were 70% stock orders and 30% drop shipments.');
    const few = row(706, 'They have placed 12 single item or low dollar orders, which is 40% of their total orders.');
    expect(profitFirst([SALES, mixed, few, PROFIT]).map((w) => w.channelId)).toEqual([707, 701, 702, 706]);
  });
});
