import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as shared from '@nudge/shared';
import {
  APPROVED_PHRASES,
  APPROVED_PHRASE_RULE,
  BANNED_PHRASES,
  BANNED_PHRASE_RULE,
  bannedPhrasesIn,
  withoutOpeningPhrase,
} from '@nudge/shared';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';

// the vocabulary is quoted from the style document, so a change here is a change to what was asked for and not a tidy-up

describe('the vocabulary is carried verbatim', () => {
  it('holds the ten approved phrases', () => {
    expect(APPROVED_PHRASES).toHaveLength(10);
    expect(APPROVED_PHRASES).toContain("You've already got momentum there.");
    expect(APPROVED_PHRASES).toContain('That gives you a straightforward value proposition.');
  });

  it('holds the six banned phrases', () => {
    expect(BANNED_PHRASES).toHaveLength(6);
    expect(BANNED_PHRASES).toContain('Based upon the parameters provided...');
    expect(BANNED_PHRASES).toContain('Would you like me to provide additional analysis?');
  });
});

describe('both paths get it, since a rule added to one has never reached the other', () => {
  it('is in the spoken instructions', () => {
    const spoken = buildRealtimeInstructions('en');
    expect(spoken).toContain("That's a natural cross-sell.");
    expect(spoken).toContain('The analysis indicates...');
  });

  it('is in the written answer prompt', () => {
    // the prompt is assembled inside a call that needs a key, so this reads the one place it is written
    const src = readFileSync(join(__dirname, '..', 'src', 'llm', 'openai-llm.provider.ts'), 'utf8');
    expect(src).toContain('APPROVED_PHRASE_RULE');
    expect(src).toContain('BANNED_PHRASE_RULE');
  });

  it('says the same thing on both, because it is built once', () => {
    expect(buildRealtimeInstructions('en')).toContain(BANNED_PHRASE_RULE);
    expect(APPROVED_PHRASE_RULE).toContain(APPROVED_PHRASES[0]);
  });
});

describe('the detector catches the family and not the exact string', () => {
  it('catches what a model actually writes', () => {
    const said = [
      'According to the available data, they are down.',
      'Our analysis shows a gap in lighting.',
      'Based on the criteria provided, here is the position.',
      'I cannot determine this with confidence.',
      'Would you like me to run a deeper analysis?',
      'Here are three potential strategies for this account.',
    ];
    for (const line of said) expect(bannedPhrasesIn(line).length, line).toBeGreaterThan(0);
  });

  it('names which rule broke rather than counting them', () => {
    expect(bannedPhrasesIn('The analysis indicates growth.')[0].rule).toBe('analysis-indicates');
  });

  it('leaves a research attribution alone', () => {
    // every research answer says where a claim came from, which is wanted, so the attribution is not a banned phrase
    expect(bannedPhrasesIn('Rated to 600 volts. According to ABB.')).toEqual([]);
    expect(bannedPhrasesIn('According to Newark, it is in stock.')).toEqual([]);
  });

  it('leaves the offer of the rest of a list alone', () => {
    // reading the next few back is copying from a result already served, and it is exactly what a long answer must offer
    expect(bannedPhrasesIn('That is the first five. Would you like the rest?')).toEqual([]);
    expect(bannedPhrasesIn('Would you like me to read the other four out?')).toEqual([]);
  });

  it('does not fall over on a missing string', () => {
    expect(bannedPhrasesIn(undefined as unknown as string)).toEqual([]);
  });
});

describe('nothing the product says for itself uses one', () => {
  it('sweeps every fixed string the contracts ship', () => {
    // the deterministic copy is the product's own, written in code, so a banned phrase in it is a mistake nothing else would catch
    const skip = new Set(['BANNED_PHRASES', 'BANNED_PHRASE_RULE', 'BANNED_PHRASE_RULES']);
    const offenders: string[] = [];
    for (const [name, value] of Object.entries(shared)) {
      if (skip.has(name)) continue;
      const strings = typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
      for (const s of strings) {
        for (const hit of bannedPhrasesIn(s)) offenders.push(`${name}: ${hit.rule}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('an answer never opens on an approved phrase', () => {
  it('takes it off the front of a line and keeps the finding', () => {
    expect(withoutOpeningPhrase("Absolutely, Adkins Systems is the one I'd lead with.")).toBe("Adkins Systems is the one I'd lead with.");
    expect(withoutOpeningPhrase('Absolutely! there is room in Lighting.')).toBe('There is room in Lighting.');
    expect(withoutOpeningPhrase('Account 136.\nAbsolutely, Lighting.')).toBe('Account 136.\nLighting.');
  });

  it('leaves the phrase alone inside a sentence', () => {
    expect(withoutOpeningPhrase('Lighting is absolutely the line.')).toBe('Lighting is absolutely the line.');
  });
});
