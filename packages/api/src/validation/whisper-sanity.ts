// the validator proves a figure was served and not that it makes sense, so this catches nonsense that traces back correctly

export interface SanityIssue {
  rule: string;
  detail: string;
}

const MONEY = String.raw`\$([\d,]+(?:\.\d+)?)`;
// raw because a template literal would eat the backslashes and leave a class matching the letters s and S
const ANY = String.raw`[\s\S]`;

function num(raw: string): number {
  return Number(raw.replace(/,/g, ''));
}

// their templates round to whole numbers
const PCT_TOLERANCE = 1;
const DIFF_TOLERANCE = 1;

function checkTotalDrop(text: string): SanityIssue[] {
  const re = new RegExp(`were ${MONEY}${ANY}{0,140}?average(?:d| was) ${MONEY}`, 'i');
  const m = re.exec(text);
  const pct = /drop of \$[\d,.]+ or (\d+)%/i.exec(text);
  if (!m || !pct) return [];
  const current = num(m[1]);
  const previous = num(m[2]);
  const stated = Number(pct[1]);
  if (stated < 100 || current <= 0 || previous <= 0) return [];
  const actual = ((previous - current) / previous) * 100;
  if (actual >= 100) return [];
  return [
    {
      rule: 'drop-of-100-percent-with-sales-remaining',
      detail: `states a ${stated}% drop while sales are still $${current.toLocaleString('en-US')}, the real fall is ${actual.toFixed(2)}%`,
    },
  ];
}

function checkStatedDifference(text: string): SanityIssue[] {
  const re = new RegExp(`were ${MONEY}${ANY}{0,140}?average(?:d| was) ${MONEY}, a drop of ${MONEY}`, 'i');
  const m = re.exec(text);
  if (!m) return [];
  const [current, previous, drop] = [num(m[1]), num(m[2]), num(m[3])];
  const expected = previous - current;
  if (Math.abs(expected - drop) <= DIFF_TOLERANCE) return [];
  return [
    {
      rule: 'stated-difference-does-not-subtract',
      detail: `states a drop of $${drop.toLocaleString('en-US')} where the two figures differ by $${expected.toLocaleString('en-US')}`,
    },
  ];
}

function checkStatedPercentage(text: string): SanityIssue[] {
  const re = new RegExp(`${MONEY} in Control[^.]*?averaged ${MONEY}`, 'i');
  if (re.test(text)) return [];
  const m = new RegExp(`This difference of ${MONEY} is a ([\\d.]+)% drop`, 'i').exec(text);
  const pair = new RegExp(`quarterly sales of ${MONEY}[^.]*?quarterly average was ${MONEY}`, 'i').exec(text);
  if (!m || !pair) return [];
  const stated = Number(m[2]);
  const [current, previous] = [num(pair[1]), num(pair[2])];
  if (previous <= 0) return [];
  const actual = ((previous - current) / previous) * 100;
  if (Math.abs(actual - stated) <= PCT_TOLERANCE) return [];
  return [
    {
      rule: 'stated-percentage-does-not-match',
      detail: `states ${stated}% where the two figures give ${actual.toFixed(1)}%`,
    },
  ];
}

function checkCostPerOrder(text: string): SanityIssue[] {
  const size = new RegExp(`average order size was ${MONEY}`, 'i').exec(text);
  const cost = new RegExp(`[Ee]ach order costs ${MONEY} to fulfill`, 'i').exec(text);
  if (!size || !cost) return [];
  const [avg, per] = [num(size[1]), num(cost[1])];
  if (per <= avg) return [];
  return [
    {
      rule: 'cost-per-order-exceeds-order-value',
      detail: `each order costs $${per.toLocaleString('en-US')} to fulfill against an average order of $${avg.toLocaleString('en-US')}`,
    },
  ];
}

const RULES = [checkTotalDrop, checkStatedDifference, checkStatedPercentage, checkCostPerOrder];

// every figure here was already served, so this reports and does not block
export function checkWhisperText(text: string): SanityIssue[] {
  return RULES.flatMap((rule) => rule(text));
}
