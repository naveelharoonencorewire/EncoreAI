import { describe, it, expect } from 'vitest';
import { asksForTheBook } from '@nudge/shared';

// "give me a list of customer" reads as a list about one customer, and must come back as the book, with no question asked

describe('a list of accounts is the book, however the rep typed it', () => {
  it('reads the ways a rep asks for the list', () => {
    for (const said of [
      'Give me a list of customer',
      'Give me a list of customers',
      'give me a customer list',
      'list my customers',
      'show me my customer list',
      'list of accounts',
      'who are my accounts',
    ]) {
      expect(asksForTheBook(said), said).toBe(true);
    }
  });

  // the danger is swallowing a question that only starts the same way, since a list ABOUT one account is not the book
  it('leaves a question about one account alone', () => {
    for (const said of [
      'give me a list of customer orders',
      'list the customer items for Hidalgo',
      'give me a list of their invoices',
      'what did this customer buy',
      'brief me on this customer',
      'how many orders has the customer placed',
    ]) {
      expect(asksForTheBook(said), said).toBe(false);
    }
  });

  // naming an account means they are asking about that account, whatever the wording around it
  it('leaves a named account alone', () => {
    expect(asksForTheBook('give me a list of customer Hidalgo Innovations')).toBe(false);
    expect(asksForTheBook('list of customers in Lighting')).toBe(false);
  });
});
