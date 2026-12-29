const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const VALUE = new Map([
  ...[...UNITS, ...TEENS].map((word, i) => [word, i] as const),
  ...TENS.map((word, i) => [word, (i + 2) * 10] as const),
]);

const nonzeroUnit = `(?:${UNITS.slice(1).join('|')})`;
const underHundred = `(?:(?:${TENS.join('|')})(?:[ -]${nonzeroUnit})?|${[...UNITS.slice(1), ...TEENS].join('|')})`;
const hundreds = `${nonzeroUnit} hundred(?: (?:and )?${underHundred})?`;
const group = `(?:${hundreds}|${underHundred})`;
const thousands = `${group} thousand(?: (?:and )?${group})?`;
const CARDINAL = new RegExp(`\\b(?:${thousands}|${group}|zero)\\b`, 'g');

function digits(words: string): string {
  let total = 0;
  let group = 0;
  for (const word of words.split(/[ ,-]+/)) {
    if (word === 'thousand' || word === 'million') {
      total += group * (word === 'million' ? 1_000_000 : 1_000);
      group = 0;
    } else if (word === 'hundred') {
      group = (group || 1) * 100;
    } else {
      group += VALUE.get(word) ?? 0;
    }
  }
  return String(total + group);
}

// a number read digit by digit as recognition writes it: words ("zero two nine"), run together ("ZEROTWONINE"), or spaced ("0 2 9 9", "0299 7500")
const DIGIT_WORD = /zero|oh|one|two|three|four|five|six|seven|eight|nine/g;
const ACCOUNT_DIGIT = '(?:(?:' + DIGIT_WORD.source + ')+|\\d{1,4})';
const SPOKEN_DIGIT_RUN = ACCOUNT_DIGIT + '(?:[, -]+' + ACCOUNT_DIGIT + '){2,}';
const BARE_DIGIT_RUN = new RegExp('\\b' + SPOKEN_DIGIT_RUN + '\\b', 'gi');
const digitRun = (groups: string): string =>
  groups
    .toLowerCase()
    .split(/[, -]+/)
    .map((word) => (/^\d+$/.test(word) ? word : (word.match(DIGIT_WORD) ?? []).map((w) => VALUE.get(w) ?? 0).join('')))
    .join('');
// "customer uh 02 9 9 ...": a hesitation between the label and the number is dropped with it
const SPOKEN_ACCOUNT = new RegExp(
  '\\b((?:account|acct|customer|cust)(?:\\s+(?:id|number|no\\.?))?[\\s,]+(?:is\\s+)?#?)(?:(?:uh|um|er|ah)\\b[,\\s]+)*' +
    '(' +
    SPOKEN_DIGIT_RUN +
    ')' +
    '(?:[ -]+(' +
    underHundred +
    '[ -]+hundred))?\\b',
  'gi',
);

export function normaliseSpokenAccountNumbers(text: string, knownNumbers: readonly string[] = []): string {
  const labelled = text.replace(SPOKEN_ACCOUNT, (match: string, label: string, units: string, ending?: string) => {
    const number = digitRun(units) + (ending ? digits(ending.toLowerCase()) : '');
    return number.length >= 4 && number.length <= 12 ? label.replace(/[\s,]+(#?)$/, ' $1') + number : match;
  });
  if (!knownNumbers.length) return labelled;
  return labelled.replace(BARE_DIGIT_RUN, (match) => {
    const number = digitRun(match);
    return knownNumbers.includes(number) ? number : match;
  });
}

const SPOKEN_YEAR = new RegExp('\\b((?:in|for|during|since|from|through|to)\\s+)twenty[ -]+(' + underHundred + ')\\b', 'gi');

// a code spelled out a letter or digit word at a time ("T H H N one two G R N"), with two letters at least so "I" in ordinary speech is left alone
const SPELLED_PART = `(?:[A-Z]|${UNITS.join('|')})`;
// a comma ends the code, and a digit word starting an amount ("three thousand units") is not part of it
const SPELLED_CODE = new RegExp(`\\b${SPELLED_PART}(?:[ -]+${SPELLED_PART}){2,}\\b(?![ -]+(?:hundred|thousand|million)\\b)`, 'g');

// written back as its letters and its digits ("THHN 12 GRN"), kept apart since where one part ends cannot always be told
export function normaliseSpelledCodes(text: string): string {
  return text.replace(SPELLED_CODE, (run: string) => {
    const parts = run.split(/[ -]+/);
    if (parts.filter((p) => /^[A-Z]$/.test(p)).length < 2) return run;
    const groups: string[] = [];
    let last: 'letter' | 'digit' | null = null;
    for (const p of parts) {
      const kind = /^[A-Z]$/.test(p) ? 'letter' : 'digit';
      const char = kind === 'letter' ? p : String(UNITS.indexOf(p.toLowerCase()));
      if (kind === last) groups[groups.length - 1] += char;
      else groups.push(char);
      last = kind;
    }
    return groups.join(' ');
  });
}

export function normaliseSpokenSalesQuestion(text: string): string {
  // GPT Live's transcript marks sounds in brackets ("[lip smack]", "[tongue click ]"), which are no words of the question
  const heard = text.replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
  const years = normaliseSpokenAccountNumbers(heard).replace(SPOKEN_YEAR, (match: string, label: string, words: string) => {
    const year = Number(digits(words.toLowerCase()));
    return year >= 10 ? label + (2000 + year) : match;
  });
  return normaliseSpelledCodes(years);
}

// a sum is said with "a hundred" and a comma after the thousands as often as not
const moneyGroup = `(?:(?:${nonzeroUnit}|a) hundred(?: (?:and )?${underHundred})?|${underHundred})`;
const moneyThousands = `${moneyGroup} thousand(?:,? (?:and )?${moneyGroup})?`;
const MONEY_WORDS = `(?:${moneyGroup} million(?:,? (?:and )?(?:${moneyThousands}|${moneyGroup}))?|${moneyThousands}|${moneyGroup}|zero)`;
// the end of a longer number read on its own is a different figure, so a sum straight after a number word is left in words
const AFTER_NUMBER_WORD = `(?<!\\b(?:${[...UNITS, ...TEENS, ...TENS].join('|')}|hundred|thousand|million)(?:,|\\sand)?\\s)`;
const DIGIT_AMOUNT = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?';
const DOLLAR_SYMBOL = new RegExp('(-?\\$)\\s*(' + DIGIT_AMOUNT + ')(?!\\d|[.,]\\d)', 'g');
const SPOKEN_DOLLARS = new RegExp(
  '(?<![\\w.,$-])' +
    AFTER_NUMBER_WORD +
    '(?:(minus |negative |-))?(' +
    DIGIT_AMOUNT +
    '|' +
    MONEY_WORDS +
    ') dollars?(?: (?:and )?(' +
    underHundred +
    '|zero|\\d{1,2}) cents?)?\\b',
  'gi',
);
const MIXED_SPOKEN_DOLLARS = new RegExp(
  String.raw`(?<![\w.,$-])(?:(minus |negative |-))?(\d{1,3})\s+thousand(?:,?\s+\$\s*(\d{1,3}(?:\.\d{1,2})?)|(?:,?\s+(?:and\s+)?(\d{1,3}(?:\.\d{1,2})?))?\s+dollars?(?: (?:and )?(` +
    underHundred +
    String.raw`|zero|\d{1,2}) cents?)?)\b(?![.,]\d)`,
  'gi',
);
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function amountIn(text: string): number {
  return Number(/^\d/.test(text) ? text.replace(/,/g, '') : digits(text.toLowerCase()));
}

export function normaliseSpokenDollars(text: string): string {
  return text
    .replace(
      MIXED_SPOKEN_DOLLARS,
      (_match, sign: string | undefined, thousands: string, symbolRest?: string, spokenRest?: string, cents?: string) => {
        const amount = Number(thousands) * 1000 + Number(symbolRest ?? spokenRest ?? '0') + (cents ? amountIn(cents) / 100 : 0);
        return USD.format(sign ? -amount : amount);
      },
    )
    .replace(DOLLAR_SYMBOL, (_match, sign: string, amount: string) => USD.format(amountIn(amount) * (sign === '-$' ? -1 : 1)))
    .replace(SPOKEN_DOLLARS, (_match, sign: string | undefined, dollars: string, cents?: string) => {
      const amount = amountIn(dollars) + (cents ? amountIn(cents) / 100 : 0);
      return USD.format(sign ? -amount : amount);
    });
}

const ORDINALS = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
  'twentieth',
  ...['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'].map((part) => 'twenty ' + part),
  'thirtieth',
  'thirty first',
];
const SPOKEN_DATE = new RegExp(
  '\\b(January|February|March|April|May|June|July|August|September|October|November|December) (' +
    ORDINALS.map((word) => word.replace(' ', '[ -]')).join('|') +
    ')(?:,? twenty[ -]+(' +
    underHundred +
    '))?\\b',
  'gi',
);

export function normaliseSpokenDates(text: string): string {
  return text.replace(SPOKEN_DATE, (_match, month: string, ordinal: string, year?: string) => {
    const day = ORDINALS.indexOf(ordinal.toLowerCase().replace('-', ' ')) + 1;
    const suffix = (day >= 11 && day <= 13 ? null : ['st', 'nd', 'rd'][(day % 10) - 1]) ?? 'th';
    return month + ' ' + day + suffix + (year ? ', ' + (2000 + Number(digits(year.toLowerCase()))) : '');
  });
}

export function normaliseSpokenProductCodes(text: string, written: string): string {
  const codes = new Set(written.match(/\b[A-Z]{2,}\d[A-Z\d-]*\b/g) ?? []);
  for (const code of [...codes].sort((a, b) => b.length - a.length)) {
    const spoken = code.match(/[A-Z]+|\d|-+/g)?.map((part) => (/^\d$/.test(part) ? '(?:' + part + '|' + UNITS[Number(part)] + ')' : part));
    if (spoken) text = text.replace(new RegExp('\\b' + spoken.join('[ -]*') + '\\b', 'gi'), code);
  }
  return text;
}

// A comparison key for an account name only. Keep punctuation inside names and never turn a bare number into a name.
export function spokenAccountNameKey(name: string): string | null {
  const key = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
    .replace(/\b\d{1,3}(?:,\d{3})+\b/g, (number) => number.replace(/,/g, ''))
    .replace(CARDINAL, digits);
  return /\b\d+\b/.test(key) && /[a-z]/.test(key) ? key : null;
}
