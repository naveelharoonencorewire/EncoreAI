import { describe, expect, it, vi } from 'vitest';
import {
  asksWhatTermsMean,
  asksWhatYouCanDo,
  CAPABILITIES_ANSWER,
  CAPABILITIES_SPOKEN,
  normaliseSpokenSalesQuestion,
  spokenFrom,
  TERMS_ANSWER,
} from '@nudge/shared';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { pipeline } from './support/pipeline';

// what it can help with must not go to a web search describing features it lacks, and what its terms mean must not be asked which customer

const FIRST_USE = "I'm new to Nudge. What can you help me with as a United Electric salesperson, and how should I get started?";
const TERMS = "What do 'opportunity behind the account' and 'openings' mean? Are those guaranteed additional sales?";
const JOINED_LOOKUP =
  'Hi Nudge So what can you do So, um, for customer two zero nine two four five zero three how much number twelve T H H N wire did they buy this year';

describe('a question about Nudge itself', () => {
  it('is read from the words', () => {
    expect(asksWhatYouCanDo(FIRST_USE)).toBe(true);
    expect(asksWhatYouCanDo('what can you do')).toBe(true);
    expect(asksWhatYouCanDo('how do I get started')).toBe(true);
    expect(asksWhatYouCanDo('What can you do to help me compare products?')).toBe(true);
    expect(asksWhatTermsMean(TERMS)).toBe(true);
    expect(asksWhatTermsMean('is the opportunity behind the account guaranteed')).toBe(true);
  });

  it('is not read into a question about an account', () => {
    expect(asksWhatYouCanDo('what can you do for Charter Steel')).toBe(false);
    expect(asksWhatYouCanDo('what can you tell me about their orders')).toBe(false);
    expect(asksWhatTermsMean('what openings does Williams Collective have')).toBe(false);
    expect(asksWhatTermsMean('where is their biggest opportunity')).toBe(false);
  });

  it.each([
    JOINED_LOOKUP,
    'What can you do? What were their sales last year?',
    'So what can you do, show me their open orders',
    'What can you do? Compare sales for williams and hollis',
  ])('leaves a concrete lookup following a help phrase to routing: %s', (text) => {
    expect(asksWhatYouCanDo(text)).toBe(false);
  });

  it('runs the item lookup instead of returning the owner guide when a Live transcript still includes help', async () => {
    const data = new MockDataProvider();
    const listCustomers = data.listCustomers.bind(data);
    vi.spyOn(data, 'listCustomers').mockImplementation(async (ids) =>
      (await listCustomers(ids)).map((customer) => (customer.custId === 1 ? { ...customer, accountNumber: '20924503' } : customer)),
    );
    const text = normaliseSpokenSalesQuestion(JOINED_LOOKUP);
    const answer = await pipeline({ data }).run('mixed-live-help', scopeFromToken('dana'), text, 'c1', undefined, {
      heard: text,
      live: true,
    });
    expect(answer.outcome).toBe('answered');
    expect(answer.resolvedCustomerName).toBe('Williams Collective');
    expect(answer.tool).toBe('GetInvoiceOrSkuHistory');
    expect(answer.answer?.written).toContain('THHN12');
  });

  it('is answered in the approved words on the typed path, with no model and no tool', async () => {
    const r = await pipeline().run('first-use', scopeFromToken('dana'), FIRST_USE, 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBeNull();
    expect(r.answer?.written).toBe(CAPABILITIES_ANSWER);
    expect(r.answer?.written).toContain('Using me is easy.');
    const t = await pipeline().run('terms', scopeFromToken('dana'), TERMS, 'c1');
    expect(t.answer?.written).toBe(TERMS_ANSWER);
    expect(t.answer?.written).toContain('Neither is guaranteed');
  });

  it('is spoken as the short cut of the guide, and the terms in full', () => {
    expect(CAPABILITIES_SPOKEN).not.toMatch(/\*\*|\[|\]/);
    expect(CAPABILITIES_SPOKEN).toContain('What did ABC Electric buy over the past year?');
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toContain(CAPABILITIES_SPOKEN);
    expect(instructions).toContain(spokenFrom(TERMS_ANSWER));
  });
});
