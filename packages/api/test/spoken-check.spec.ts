import { describe, it, expect } from 'vitest';
import { checkSpoken } from '../src/realtime/spoken-check';
import { SpokenLedger } from '../src/realtime/spoken-ledger';

// the figures the session was actually served
const ORDERS = [
  'Total orders: 459',
  'Average order value: $492',
  'Normal orders: 90',
  'Large orders: 2',
  'Large order sales: $24,035',
  'Small orders: 45',
  'Small order sales: -$2,400',
  'Single-item orders: 227',
  'Orders sold at a loss: 0',
];

describe('the check catches what the model actually did', () => {
  it('flags the three numbers the session was never served', () => {
    // verbatim from an exchange where the tool served one set of figures and the rep was told another
    const spoken =
      "Williams Collective has placed a total of 97 orders. They've had 14 orders that were under $500, and 4 orders that resulted in a loss.";
    const r = checkSpoken(spoken, ORDERS);
    expect(r.ok).toBe(false);
    expect(r.unsupported).toEqual(expect.arrayContaining(['97', '14', '4', '500']));
  });

  it('passes an answer that quotes the figures it was given', () => {
    const spoken = 'They placed 459 orders, 45 of them small, and none at a loss. Average order value $492.';
    const r = checkSpoken(spoken, ORDERS);
    expect(r.ok).toBe(true);
    expect(r.unsupported).toEqual([]);
  });

  it('treats a formatted figure and its bare form as the same number', () => {
    // the model may say "24,035", "$24,035" or "24035", and all three are the same fact
    for (const said of ['$24,035', '24,035', '24035']) {
      expect(checkSpoken(`Large orders came to ${said}.`, ORDERS).ok).toBe(true);
    }
  });

  it('separates a carried-over figure from an invented one', () => {
    // both are banned, but they are different mistakes and a single count would hide which one the model is making
    const r = checkSpoken('Their margin is 11.5% on 459 orders, and 97 returns.', ORDERS, ['Gross margin: 11.5%']);
    expect(r.matched).toContain('459');
    expect(r.carried).toContain('11.5');
    expect(r.unsupported).toContain('97');
    expect(r.ok).toBe(false);
  });

  it('does not flag an answer with no figures at all', () => {
    const r = checkSpoken('I do not have that breakdown for them.', ORDERS);
    expect(r.ok).toBe(true);
  });

  it('flags a rounded figure, which is the quiet version of the same fault', () => {
    const r = checkSpoken('They placed about 460 orders.', ORDERS);
    expect(r.unsupported).toContain('460');
  });
});

describe('the ledger scopes figures to the session and the turn', () => {
  it('says nothing when the session has served no figures', () => {
    const v = new SpokenLedger().check('s1', 'They placed 459 orders.');
    // nothing to check against is not a pass, and the report must not count it
    expect(v.checked).toBe(false);
  });

  it('checks a spoken line against the turn that was just served', () => {
    const l = new SpokenLedger();
    l.serve('s1', ORDERS);
    expect(l.check('s1', 'They placed 459 orders.').ok).toBe(true);
    expect(l.check('s1', 'They placed 97 orders.').unsupported).toContain('97');
  });

  it('keeps one session out of another', () => {
    const l = new SpokenLedger();
    l.serve('s1', ORDERS);
    l.serve('s2', ['Returns: 61']);
    expect(l.check('s2', 'They placed 459 orders.').unsupported).toContain('459');
    expect(l.check('s1', 'They had 61 returns.').unsupported).toContain('61');
  });

  // a turn ends when the model speaks, not when a tool answers, since a compound question calls two tools before saying anything
  it('counts a figure from a previous answer as carried, not invented', () => {
    const l = new SpokenLedger();
    l.serve('s1', ['Returns: 61']);
    l.check('s1', 'They had 61 returns.');
    l.serve('s1', ORDERS);
    const v = l.check('s1', 'They placed 459 orders and had 61 returns.');
    expect(v.matched).toContain('459');
    expect(v.carried).toContain('61');
    expect(v.unsupported).toEqual([]);
  });

  // a briefing and a trade answer in one breath must not have every figure from the briefing reported as carried
  it('allows both tools of a compound question, where nothing was said between them', () => {
    const l = new SpokenLedger();
    l.serve('s1', ['Returns: 61']);
    l.serve('s1', ORDERS);
    const v = l.check('s1', 'They placed 459 orders and had 61 returns.');
    expect(v.matched).toEqual(expect.arrayContaining(['459', '61']));
    expect(v.carried).toEqual([]);
    expect(v.ok).toBe(true);
  });

  // the model can add a sentence off one tool call, and the figures it was just given must not fall out of reach the moment it opens its mouth
  it('keeps the last result in reach for a second line spoken off it', () => {
    const l = new SpokenLedger();
    l.serve('s1', ORDERS);
    l.check('s1', 'They placed 459 orders.');
    expect(l.check('s1', 'That is 459 in the last year.').ok).toBe(true);
  });

  // a period refusal naming the data's end month must not trip the grounding alert
  it('lets the model repeat a date the tool itself said in a refusal', () => {
    const l = new SpokenLedger();
    l.serve('s1', ORDERS);
    l.check('s1', 'They placed 459 orders.');
    l.serve('s1', [], 'I only hold 12 months back from February 2026, so there is no first quarter in it.');
    const v = l.check('s1', 'I cannot reach that quarter. The figures run back 12 months from February 2026.');
    expect(v.unsupported).toEqual([]);
    expect(v.ok).toBe(true);
  });

  // words are not figures: a tool that served only a sentence has still served nothing quotable
  it('stays unchecked when every result carried words and no figures', () => {
    const l = new SpokenLedger();
    l.serve('s1', [], 'I have nothing on that account for it.');
    expect(l.check('s1', 'They placed 459 orders.').checked).toBe(false);
  });

  it('forgets a session when its call ends', () => {
    const l = new SpokenLedger();
    l.serve('s1', ORDERS);
    l.end('s1');
    expect(l.check('s1', 'They placed 459 orders.').checked).toBe(false);
  });

  it('stays unchecked when the only result served was empty', () => {
    const l = new SpokenLedger();
    l.serve('s1', []);
    expect(l.check('s1', 'anything').checked).toBe(false);
  });

  it('clears the allowance after an empty result, so an earlier figure is carried rather than grounded', () => {
    // a refusal or a no-data result followed by the previous turn's figures must not be reported as grounded
    const l = new SpokenLedger();
    l.serve('s1', ORDERS);
    // the answer that turn is what closes it, and every spoken line reaches the ledger, so the live path always has one here
    l.check('s1', 'They placed 459 orders.');
    l.serve('s1', []);
    const v = l.check('s1', 'They placed 459 orders.');
    expect(v.checked).toBe(true);
    expect(v.ok).toBe(false);
    expect(v.carried).toContain('459');
    expect(v.matched).toEqual([]);
  });
});
