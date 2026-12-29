import { describe, expect, it } from 'vitest';
import { guardRefusal } from '../src/classification/refusal-guard';
import { asksAMarketEvent, namesSomethingToLookUp } from '@nudge/shared';

// an application question is neither refused as out of scope nor searched at length and then refused on tiers

describe('an application question is not out of scope', () => {
  // "I can only help with your accounts" is the wrong reply to a question any general model answers in a line
  it('takes back a refusal of what to use for a job', () => {
    const g = guardRefusal('unsupported_request', 'I need to detect boxes on a dusty conveyor. What sensor should I use?', null);
    expect(g.intent).toBe('industry_knowledge');
    expect(g.overridden).toBe(true);
  });

  it('takes back the rest of the same section', () => {
    for (const q of [
      'An operator entering a hazardous machine area needs to stop the machine. What should I use?',
      'I need variable-speed control on a 50 HP pump. What do I need?',
      'A PLC cabinet keeps overheating. How do I fix it?',
    ]) {
      expect(guardRefusal('unsupported_request', q, null).intent, q).toBe('industry_knowledge');
    }
  });

  // the guard is asymmetric on purpose, and widening it must not turn a task or an off-topic question into an answer
  it('leaves a task refused, whatever it names', () => {
    for (const q of ['email the sensor datasheet to my customer', 'schedule a call about the conveyor', 'add a motor to my order']) {
      expect(guardRefusal('unsupported_request', q, null).overridden, q).toBe(false);
    }
  });

  it('leaves a question about nothing the distributor sells refused', () => {
    for (const q of ['what is the capital of France', 'write me a poem', 'what is the price of bitcoin']) {
      expect(guardRefusal('unsupported_request', q, null).overridden, q).toBe(false);
    }
  });

  it('leaves the whole-book route alone', () => {
    expect(guardRefusal('unsupported_request', 'list my accounts', null).intent).toBe('portfolio');
  });
});

describe('the published route needs something to look up', () => {
  // a question naming no company is not searched at length only to come back saying it will not stand behind what it found
  it('finds nothing to look up in a question naming no company', () => {
    for (const q of [
      'An operator entering a hazardous machine area needs to stop the machine. What should I use?',
      'I need to detect boxes on a dusty conveyor. What sensor should I use?',
      'VFDs keep tripping when large motors elsewhere in the plant start. What is happening?',
      'a PLC cabinet keeps overheating, how do I fix it',
      // "the United States" is where the market is, and reading it as a name profiles one small maker
      'What current market or regulatory changes could affect demand for industrial motor-control products in the United States? Use current authoritative sources, include dates, and translate the findings into three sales actions.',
      // a region and a state are markets too, and read as names they profiled one contractor and found no rebates
      'What big data center projects have been announced in the Midwest this year?',
      'What utility rebates are available in Missouri for LED lighting upgrades?',
      'Are there new data centers going up in North Carolina or the Pacific Northwest?',
    ]) {
      expect(namesSomethingToLookUp(q), q).toBe(false);
    }
  });

  it('still finds a company named beside a place', () => {
    expect(namesSomethingToLookUp('What is Siemens building in the United States this year?')).toBe(true);
  });

  // these are real research questions and the guard must never take them off the published route
  it('finds the maker in a question that names one', () => {
    for (const q of [
      'When should I sell a Siemens SINAMICS drive instead of a Siemens soft starter?',
      "What's the difference between Rockwell CompactLogix and ControlLogix?",
      'How do Schneider Altivar, TeSys and Modicon work together?',
      'What is happening at Mercury Marine at the moment?',
      'Where does Lutron Vive fit?',
    ]) {
      expect(namesSomethingToLookUp(q), q).toBe(true);
    }
  });

  // the company lookup gathers what it finds about the maker, so a market event asked of one goes to the search, which answers the event
  it('reads a price rise, a lead time or a shortage asked of a maker as a market event', () => {
    expect(asksAMarketEvent('Have Eaton or Schneider Electric announced price increases recently?')).toBe(true);
    expect(asksAMarketEvent('What are Siemens lead times on drives right now?')).toBe(true);
    expect(asksAMarketEvent('Is ABB putting product on allocation?')).toBe(true);
    expect(asksAMarketEvent('What is happening at Mercury Marine at the moment?')).toBe(false);
    expect(asksAMarketEvent("What's the difference between Rockwell CompactLogix and ControlLogix?")).toBe(false);
  });

  // a catalog number is a thing to look up even where nothing in the sentence is capitalised
  it('finds a part number with no capitals anywhere', () => {
    expect(namesSomethingToLookUp('what is the rating on 140M-C2E-B25')).toBe(true);
  });

  // the first word of a sentence is capitalised by grammar, and the trade capitalises its acronyms
  it('is not fooled by the first word or by a trade acronym', () => {
    expect(namesSomethingToLookUp('Motors hundreds of feet from VFDs keep failing.')).toBe(false);
    expect(namesSomethingToLookUp('PLC cabinets overheat. What do I do?')).toBe(false);
  });
});
