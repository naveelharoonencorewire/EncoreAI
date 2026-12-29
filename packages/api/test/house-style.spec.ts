import { describe, it, expect } from 'vitest';
import { houseStyle, questionInHouseStyle, withoutLongDashes } from '@nudge/shared';
import type { WhisperBundle } from '@nudge/shared';
import { writtenInHouseStyle } from '../src/answer/house-written';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the model writes these into briefings, which is copy a rep reads
const EM = String.fromCharCode(0x2014);
const EN = String.fromCharCode(0x2013);
const LQ = String.fromCharCode(0x201c);
const RQ = String.fromCharCode(0x201d);
const RS = String.fromCharCode(0x2019);

describe('no long dash reaches a reader', () => {
  it('turns one between clauses into a comma', () => {
    expect(withoutLongDashes(`$0 over the last 24 months${EM}but there is an opportunity`)).toBe(
      '$0 over the last 24 months, but there is an opportunity',
    );
  });

  it('turns a spaced one into a comma without doubling the spaces', () => {
    expect(withoutLongDashes(`a year ago ${EM} an $11,900 difference`)).toBe('a year ago, an $11,900 difference');
  });

  it('reads a range between figures as "to", since a comma would make it two figures', () => {
    expect(withoutLongDashes(`10${EN}20 orders`)).toBe('10 to 20 orders');
    expect(withoutLongDashes(`between 2024 ${EN} 2026`)).toBe('between 2024 to 2026');
  });

  it('leaves a plain hyphen alone', () => {
    expect(withoutLongDashes('year-over-year change')).toBe('year-over-year change');
  });

  it('corrects every string an answer carries, not only the one that was checked', () => {
    const fixed = houseStyle({
      spoken: `Sales fell${EM}sharply.`,
      written: `Sales fell${EM}sharply.`,
      factualClaims: [`Control${EM}$22,356`],
      suggestedTalkingPoints: [],
    });
    expect(fixed.spoken).toBe('Sales fell, sharply.');
    expect(fixed.written).toBe('Sales fell, sharply.');
    expect(fixed.factualClaims).toEqual(['Control, $22,356']);
  });

  it('survives a field that is not a string', () => {
    expect(houseStyle({ spoken: 'fine', count: 3, nested: { a: 1 } }).count).toBe(3);
  });

  it('takes the long dash and the curly quotes out of a question the model wrote', () => {
    const asked = `What would you like to know about ENS ${EM} their briefing, revenue, or ${LQ}top items${RQ}? It${RS}s up to you.`;
    expect(questionInHouseStyle(asked)).toBe(
      `What would you like to know about ENS, their briefing, revenue, or "top items"? It's up to you.`,
    );
  });

  it('asks the model its own question in house style', async () => {
    class AsksWithADash extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'clarification_required',
          requiresClarification: true,
          clarificationQuestion: `What would you like to know about ENS ${EM} their briefing or revenue?`,
          entities: { ...c.entities, customerName: null },
        };
      }
    }
    const llm = new AsksWithADash();
    const p = pipeline({ llm });
    const r = await p.run('dash', scopeFromToken('dana'), 'what about ENS', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('What would you like to know about ENS, their briefing or revenue?');
  });
});

describe('the rule is stated where nothing downstream can correct it', () => {
  it('tells the voice model, since audio cannot be fixed after it is spoken', () => {
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toContain('Never write a long dash');
    expect(instructions).toContain('plain hyphen');
  });

  it('tells the voice model it can look things up rather than declining', () => {
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toContain('NEVER say you cannot access news');
  });
});

// a range dash turned into a comma reads "$20,000, $50,000 installed", which is two figures and not a range
describe('no curly quote reaches a reader', () => {
  it('straightens them in every string a generated answer carries', () => {
    const styled = houseStyle({ spoken: `they${RS}ve grown`, written: `they${RS}ve said ${LQ}yes${RQ}`, followUps: [`what${RS}s next`] });
    expect(styled.spoken).toBe("they've grown");
    expect(styled.written).toBe('they\'ve said "yes"');
    expect(styled.followUps).toEqual(["what's next"]);
  });

  it('straightens them in the written briefing', () => {
    expect(writtenInHouseStyle(`Since they${RS}ve picked up, they${RS}ve room to grow`, { whispers: [] } as unknown as WhisperBundle)).toBe(
      "Since they've picked up, they've room to grow",
    );
  });
});

describe('a range with a currency sign', () => {
  it('reads as a range and not as two figures', () => {
    expect(withoutLongDashes('about $20,000\u2013$50,000 installed')).toBe('about $20,000 to $50,000 installed');
    expect(withoutLongDashes('the $1\u2013$2.50-per-square-foot benchmark')).toBe('the $1 to $2.50-per-square-foot benchmark');
    expect(withoutLongDashes('savings of 20%\u201350%')).toBe('savings of 20% to 50%');
    expect(withoutLongDashes('a quick win \u2014 then the rest')).toBe('a quick win, then the rest');
  });
});
