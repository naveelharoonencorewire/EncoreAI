import { describe, it, expect } from 'vitest';
import { REALTIME_ARGS, toolArguments } from '@nudge/shared';

// a browser naming arguments by hand drops the rest, and then research cannot work on voice at all

describe('every declared argument survives marshalling', () => {
  // productName declared, asked for in the tool schema and read by the server but never marshalled silently widens a group question
  it('carries the product group a whole-book ranking is narrowed to', () => {
    expect(toolArguments({ view: 'group_leaders', productName: 'Lighting' }).productName).toBe('Lighting');
  });

  it('carries every argument the contract declares, one by one', () => {
    // named off the contract, since a list written out by hand here rots the same way a hand-written marshaller does
    for (const name of REALTIME_ARGS) {
      const sent = ['byGroup', 'latestInvoice', 'itemTotal', 'specificQuestion'].includes(name) ? true : `value-for-${name}`;
      const got = toolArguments({ [name]: sent }) as Record<string, unknown>;
      expect(got[name], `${name} was dropped on the way to the server`).toBe(sent);
    }
  });

  it('declares the arguments the server actually reads', () => {
    for (const name of ['productName', 'startAt', 'view', 'subject', 'asked']) {
      expect(REALTIME_ARGS, `${name} is read by the server`).toContain(name);
    }
  });
});

describe('what the model chose reaches the server whole', () => {
  it('carries the research subject, which is the whole of a research call', () => {
    const a = toolArguments({ subject: 'iAutomation', needs: 'background' });
    expect(a.subject).toBe('iAutomation');
    expect(a.needs).toBe('background');
  });

  it('carries the parameters that decide which slice of an answer is served', () => {
    const a = toolArguments({
      customerName: 'I-AUTOMATION',
      focus: 'orders',
      sort: 'units',
      filter: 'gap',
      view: 'growth',
      period: 'last_quarter',
      byGroup: true,
    });
    expect(a.focus).toBe('orders');
    expect(a.sort).toBe('units');
    expect(a.filter).toBe('gap');
    expect(a.view).toBe('growth');
    expect(a.period).toBe('last_quarter');
    expect(a.byGroup).toBe(true);
  });

  it('carries what a history question named', () => {
    const a = toolArguments({ itemQuery: 'lighting', latestInvoice: true, invoiceNumber: 'S4906561.15' });
    expect(a.itemQuery).toBe('lighting');
    expect(a.latestInvoice).toBe(true);
    expect(a.invoiceNumber).toBe('S4906561.15');
  });

  it('reads an absent or empty value as absent rather than as an empty string', () => {
    const a = toolArguments({ customerName: '   ', focus: '' });
    expect(a.customerName).toBeNull();
    expect(a.focus).toBeNull();
  });

  it('ignores a value of the wrong type rather than passing it on', () => {
    const a = toolArguments({ byGroup: 'yes', latestInvoice: 1, subject: 42 });
    expect(a.byGroup).toBeUndefined();
    expect(a.latestInvoice).toBeUndefined();
    expect(a.subject).toBeNull();
  });

  it('does not invent a parameter the model never sent', () => {
    const a = toolArguments({});
    expect(Object.values(a).every((v) => v === null || v === undefined)).toBe(true);
  });
});
