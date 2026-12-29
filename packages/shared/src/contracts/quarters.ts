export interface QuarterSales {
  // the quarter's last day, yyyy-mm-dd
  end: string;
  sales: number;
}

const QUARTER_BY_QUARTER =
  /\b(?:by|each|every|per)\s+quarter\b|\bquarter[\s-]+(?:by|on|to)[\s-]+quarter\b|\bquarterly\b|\b(?:largest|biggest|best|highest|lowest|smallest|worst)\s+quarter\b/i;

export function asksQuarterByQuarter(text: string): boolean {
  return QUARTER_BY_QUARTER.test(text);
}

// asking when a fall began wants a point in time, which only a series can give and the year on year trend cannot
const WHEN_IT_FELL =
  /\bwhen\s+(?:did|have|has|were)\b[^.?!]*\b(?:start|began|begin|first)\w*\b[^.?!]*\b(?:drop|declin|fall|fell|slip|slid|slow|dip)\w*|\bwhen\s+did\b[^.?!]*\b(?:drop|decline|fall|slide|slowdown|dip)\w*\s+(?:start|begin)\w*|\bsince\s+when\b[^.?!]*\b(?:down|drop|declin|fall|slip)\w*/i;

export function asksWhenItFell(text: string): boolean {
  return WHEN_IT_FELL.test(text);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function quarterName(end: string): string {
  const [y, m] = end.slice(0, 10).split('-').map(Number);
  return `${MONTHS[m - 3]} to ${MONTHS[m - 1]} ${y}`;
}
