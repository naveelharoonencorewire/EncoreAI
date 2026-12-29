import { describe, it, expect } from 'vitest';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// their text states one opportunity two ways, over twenty four months in the long form and per year in the short, so calling the long figure yearly doubles it
describe('a figure keeps the period its source gave it', () => {
  it('tells the voice model not to supply a period the source left off', () => {
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toMatch(/period its own source gave it/i);
    expect(instructions).toMatch(/per year, per month or per quarter/i);
  });

  it('speaks the short form, which is the one that states its period', async () => {
    const data = new MockDataProvider();
    const tools = router(data);
    const bundle = await tools.run({
      tool: 'GetCustomerBriefing',
      customer: { custId: 1, name: 'Williams Collective', customerType: null },
      category: null,
      scope: scopeFromToken('marcus'),
    });
    const withShort = bundle.whispers.filter((w) => w.shortText);
    expect(withShort.length).toBeGreaterThan(0);
    for (const w of withShort) {
      expect(w.spokenText ?? w.shortText).not.toBe(w.text);
    }
  });

  it('accepts a figure that only the short form carries, since the short form is what gets said', () => {
    const validator = new ValidationService();
    const bundle = {
      customer: { custId: 1, name: 'Acme', customerType: null },
      category: null,
      asOf: 'June 2025',
      partial: false,
      whispers: [
        {
          id: 'w1',
          custId: 1,
          customerName: 'Acme',
          category: 'Revenue' as const,
          channelId: 1,
          channelDescription: 'Wallet Share Expansion',
          text: 'The customer has purchased $0 over the last 24 months, but they could potentially buy $203,903.',
          shortText: 'The customer is buying $0 of Sensors, but could buy $101,952 more per year.',
          spokenText: null,
          productCategory: 'Sensors',
          opportunityGap: null,
          realisticOpportunity: null,
          revenueImpact: null,
          grossProfitImpact: null,
          rank: 1,
          evidence: { asOf: 'June 2025', source: 'NudgeWhispers' },
        },
      ],
    };
    const said = (figure: string): { spoken: string; written: string; factualClaims: string[]; suggestedTalkingPoints: string[] } => ({
      spoken: `Acme could buy ${figure} more per year.`,
      written: `Acme could buy ${figure} more per year.`,
      factualClaims: [],
      suggestedTalkingPoints: [],
    });
    expect(validator.validate(said('$101,952'), bundle).ok).toBe(true);
    // the long form's figure is the same opportunity over two years, so saying it per year is a figure nothing served
    expect(validator.validate(said('$407,806'), bundle).ok).toBe(false);
  });
});
