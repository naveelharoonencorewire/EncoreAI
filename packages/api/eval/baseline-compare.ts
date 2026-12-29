// a total inside the usual noise can hide a case that passed every earlier run and now fails every run, so each case is compared on its own

export interface Baseline {
  runs: number;
  recorded: string;
  cases: Record<string, number>;
}

// below this a drop is read as the change and not the noise: a case at 3 of 3 failing all 3 is 0.008, failing 2 of 3 is 0.104
export const DROP_CHANCE = 0.02;

export interface Comparison {
  fresh: string[];
  gone: string[];
  missed: string[];
  gained: string[];
  wobbled: string[];
  dropped: string[];
}

function likelyRate(passed: number, runs: number): number {
  return (passed + 1) / (runs + 2);
}

function choose(n: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

function atMost(passed: number, runs: number, rate: number): number {
  let sum = 0;
  for (let k = 0; k <= passed; k++) sum += choose(runs, k) * rate ** k * (1 - rate) ** (runs - k);
  return sum;
}

export function compareToBaseline(base: Baseline, passes: Record<string, number>, runs: number): Comparison {
  const c: Comparison = { fresh: [], gone: [], missed: [], gained: [], wobbled: [], dropped: [] };
  for (const [key, now] of Object.entries(passes)) {
    if (!(key in base.cases)) {
      c.fresh.push(`${now}/${runs}  ${key}`);
      continue;
    }
    const chance = atMost(now, runs, likelyRate(base.cases[key], base.runs));
    const line = `${base.cases[key]}/${base.runs} -> ${now}/${runs}  (chance ${chance.toFixed(3)})  ${key}`;
    if (chance < DROP_CHANCE) c.dropped.push(line);
    else if (now / runs < base.cases[key] / base.runs) c.wobbled.push(line);
    else if (now / runs > base.cases[key] / base.runs) c.gained.push(line);
    // a case failing as often as it always has is no change, and still a miss worth seeing
    else if (now < runs) c.missed.push(line);
  }
  for (const key of Object.keys(base.cases)) if (!(key in passes)) c.gone.push(key);
  return c;
}

export function comparisonLines(c: Comparison): string[] {
  return [
    ...c.fresh.map((l) => `  new     ${l}`),
    ...c.gone.map((k) => `  gone            ${k}`),
    ...c.missed.map((l) => `  missed  ${l}`),
    ...c.gained.map((l) => `  better  ${l}`),
    ...c.wobbled.map((l) => `  wobble  ${l}`),
    ...c.dropped.map((l) => `  DROPPED ${l}`),
  ];
}

export function addToBaseline(base: Baseline, passes: Record<string, number>, runs: number, recorded: string): Baseline {
  const cases: Record<string, number> = {};
  for (const key of new Set([...Object.keys(base.cases), ...Object.keys(passes)])) cases[key] = (base.cases[key] ?? 0) + (passes[key] ?? 0);
  return { runs: base.runs + runs, recorded, cases };
}
