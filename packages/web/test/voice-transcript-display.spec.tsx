// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Message } from '../src/message';

afterEach(cleanup);

describe('Voice transcript display', () => {
  it('formats account IDs, dollars, dates and grounded SKU codes in the spoken answer', () => {
    render(
      <Message
        token="token"
        onAsk={vi.fn()}
        message={{
          role: 'assistant',
          via: 'voice',
          outcome: 'answered',
          account: { custId: 1, name: 'EXAMPLE/ELECTRIC  02886400', accountNumber: '2886400' },
          text: '## EXAMPLE/ELECTRIC 02886400 - THHN12\n- WIRE/COPPER (THHN12WHT) - Sales $932',
          liveTranscript:
            'that. Customer 02886400 bought three thousand one hundred and twenty seven dollars between January first and October twenty fifth, twenty twenty six. The largest is wire copper THHN one two WHT at nine hundred and thirty two dollars.',
        }}
      />,
    );
    expect(
      screen.getByText(
        'that. Customer 02886400 (EXAMPLE/ELECTRIC) bought $3,127.00 between January 1st and October 25th, 2026. The largest is wire copper THHN12WHT at $932.00.',
      ),
    ).toBeTruthy();
  });

  it('writes a code GPT Live spelled out letter by letter as the code', () => {
    render(
      <Message
        token="token"
        onAsk={vi.fn()}
        message={{
          role: 'assistant',
          via: 'voice',
          outcome: 'answered',
          account: { custId: 1, name: 'EXAMPLE/ELECTRIC  02886400', accountNumber: '02886400' },
          text: '## EXAMPLE/ELECTRIC  02886400 - THHN12GRN\n- Sales over 1 January 2026 to 25 October 2026: $628',
          liveTranscript:
            'EXAMPLE slash ELECTRIC zero two eight eight six four zero zero bought six hundred twenty eight dollars of T H H N one two G R N, two thousand units on four orders from January to October this year.',
        }}
      />,
    );
    expect(screen.getByText(/bought \$628\.00 of THHN12GRN, two thousand units/)).toBeTruthy();
  });

  it('uses digits for an unlabelled spoken ID when the written answer confirms that account', () => {
    render(
      <Message
        token="token"
        onAsk={vi.fn()}
        message={{
          role: 'assistant',
          via: 'voice',
          outcome: 'not_found',
          text: 'I could not find it for EXAMPLE/ELECTRIC 02886400.',
          liveTranscript: 'I could not find it for example electric zero two eight eight six four zero zero.',
        }}
      />,
    );
    expect(screen.getByText('I could not find it for example electric 02886400.')).toBeTruthy();
  });

  it('formats amounts already transcribed as digits with the word dollars', () => {
    render(
      <Message
        token="token"
        onAsk={vi.fn()}
        message={{
          role: 'assistant',
          via: 'voice',
          outcome: 'answered',
          text: 'Sales figures',
          liveTranscript: 'They spent 14,573 dollars, 932.25 dollars, and 400 dollars and 38 cents.',
        }}
      />,
    );
    expect(screen.getByText('They spent $14,573.00, $932.25, and $400.38.')).toBeTruthy();
  });

  it('formats mixed digit and word amounts as one dollar value', () => {
    render(
      <Message
        token="token"
        onAsk={vi.fn()}
        message={{
          role: 'assistant',
          via: 'voice',
          outcome: 'answered',
          text: 'Annual sales: $251,143\nPrevious year sales: $251,376',
          liveTranscript:
            'Annual sales were 251 thousand, 143 dollars. Previous year sales were 251 thousand, $376.00. Returns were 2 thousand and 150 dollars and fifty cents. They purchased 31 product groups.',
        }}
      />,
    );
    expect(
      screen.getByText(
        'Annual sales were $251,143.00. Previous year sales were $251,376.00. Returns were $2,150.50. They purchased 31 product groups.',
      ),
    ).toBeTruthy();
  });

  it('leaves unrelated account numbers and product names alone, and keeps explicitly stated cents', () => {
    render(
      <Message
        token="token"
        onAsk={vi.fn()}
        message={{
          role: 'assistant',
          via: 'voice',
          outcome: 'answered',
          account: { custId: 1, name: 'Example Electric', accountNumber: '114422' },
          text: '## Example Electric',
          liveTranscript: 'Customer 00114422 paid five dollars and thirty eight cents. Customer 54321 bought model THHN one two WHT.',
        }}
      />,
    );
    expect(screen.getByText('Customer 00114422 (Example Electric) paid $5.38. Customer 54321 bought model THHN one two WHT.')).toBeTruthy();
  });
});
