import {
  normaliseSpokenDates,
  normaliseSpokenDollars,
  normaliseSpokenProductCodes,
  normaliseSpokenSalesQuestion,
  normaliseSpokenAccountNumbers,
} from '@nudge/shared';
import type { GeneratedAnswer } from '@nudge/shared';

export function spokenTranscriptDisplay(
  transcript: string | undefined,
  written: string,
  account?: GeneratedAnswer['account'],
): string | undefined {
  if (!transcript?.trim()) return undefined;
  const knownNumbers = [...(written.match(/\b0\d{6,11}\b/g) ?? []), ...(account?.accountNumber ? [account.accountNumber] : [])];
  const text = normaliseSpokenProductCodes(
    normaliseSpokenDates(
      normaliseSpokenDollars(normaliseSpokenSalesQuestion(normaliseSpokenAccountNumbers(transcript.trim(), knownNumbers))),
    ),
    written,
  );
  const accountNumber = account?.accountNumber ?? account?.name.match(/\s+(\d{5,12})$/)?.[1];
  if (!account || !accountNumber) return text;

  const unpad = (number: string): string => number.replace(/^0+(?=\d)/, '');
  const label = account.name
    .replace(/\s+(\d{5,12})$/, (suffix, number: string) => (unpad(number) === unpad(accountNumber) ? '' : suffix))
    .trim();
  if (!label || label.toLowerCase() === accountNumber.toLowerCase() || text.toLowerCase().includes(label.toLowerCase())) return text;

  let named = false;
  return text.replace(/\b(?:customer|account)(?:\s+(?:id|number))?\s+#?(\d{5,12})\b/gi, (mention, number: string) => {
    if (named || unpad(number) !== unpad(accountNumber)) return mention;
    named = true;
    return mention + ' (' + label + ')';
  });
}
