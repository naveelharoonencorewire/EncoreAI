import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// a field the prompt tells the model to set but the shape does not declare comes back empty, so a lapsed question gets best sellers

const source = readFileSync(join(__dirname, '..', 'src', 'llm', 'openai-llm.provider.ts'), 'utf8');

// the one line that tells the model what to return, which is the contract the rest of the prompt is written against
const declaredShape = source.split('\n').find((l) => l.includes('"intent": string') && l.includes('"confidence": number'));

// every routing parameter the pipeline reads off a classification, so a field instructed but not declared cannot ship
const CONSUMED = [
  'focus',
  'itemSort',
  'itemView',
  'groupFilter',
  'groupView',
  'portfolioView',
  'periodWindow',
  'byGroup',
  'unsupportedTopic',
  'researchSubject',
  'researchNeeds',
  'researchSite',
  'alsoAsked',
];

// words the two instruction patterns also catch in ordinary sentences, which are no field
const NOT_FIELDS = ['it', 'set', 'ALWAYS'];

describe('the classifier declares every field it is told to set', () => {
  it('has a declared output shape at all', () => {
    expect(declaredShape).toBeDefined();
  });

  it.each(CONSUMED)('declares %s', (field) => {
    // absent here and the model returns nothing for it, the pipeline takes its default, and the answer is confident and wrong
    expect(declaredShape).toContain(`"${field}"`);
  });

  it('declares every parameter the prompt instructs the model to set', () => {
    // reads the instructions themselves, so a parameter added to the prompt without the shape fails here
    const instructed = new Set<string>();
    for (const m of source.matchAll(/\bset (\w+) to\b/g)) instructed.add(m[1]);
    for (const m of source.matchAll(/\bwhen intent is [a-z_]+, (?:also set )?(\w+)/gi)) instructed.add(m[1]);
    const missing = [...instructed].filter((f) => !NOT_FIELDS.includes(f) && !declaredShape?.includes(`"${f}"`));
    expect(missing).toEqual([]);
  });
});
