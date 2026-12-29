// the answer writer is told one line per whisper and still sometimes restates a whisper in the feed's words after giving it in its own

const STOP = new Set(
  'the a an and or of for to in on at is are was were be been being have has had they their them this that these those with from over by as it its our we you your which who than then not no per'.split(
    ' ',
  ),
);

const SAID_ALREADY = 0.75;

interface Said {
  words: Set<string>;
  numbers: Set<string>;
  names: Set<string>;
}

function namesOf(text: string): Set<string> {
  return new Set(text.match(/(?<![.!?]\s|^)\b[A-Z][a-z]+/g) ?? []);
}

function wordsOf(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z]+/g) ?? [])
      .filter((w) => w.length > 2 && !STOP.has(w))
      .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)),
  );
}

function numbersOf(text: string): Set<string> {
  return new Set((text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, '')));
}

// three digits or more, an item code or an amount, which two different whispers do not share by chance
function distinctive(numbers: Set<string>): string[] {
  return [...numbers].filter((n) => n.split('.')[0].length >= 3);
}

function saidOf(text: string): Said {
  return { words: wordsOf(text), numbers: numbersOf(text), names: namesOf(text) };
}

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z"“])/);
}

function repeats(sentence: string, earlier: readonly Said[]): boolean {
  const s = saidOf(sentence);
  if (distinctive(s.numbers).length > 0 || s.words.size < 3) return false;
  return earlier.some((e) => {
    const shared = [...s.words].filter((w) => e.words.has(w)).length;
    return (
      shared / s.words.size >= SAID_ALREADY && [...s.numbers].every((n) => e.numbers.has(n)) && [...s.names].every((n) => e.names.has(n))
    );
  });
}

export function withoutRepeatedLines(written: string): string {
  const earlier: Said[] = [];
  const out: string[] = [];
  for (const line of written.split('\n')) {
    if (!line.startsWith('- ')) {
      out.push(line);
      continue;
    }
    const body = line.slice(2);
    const figures = distinctive(numbersOf(body));
    // every item code and amount in it already given by one earlier line is that whisper again in other words
    if (figures.length >= 2 && earlier.some((e) => figures.every((n) => e.numbers.has(n)))) continue;
    const kept = sentences(body).filter((s) => !repeats(s, earlier));
    if (kept.length === 0) continue;
    out.push(`- ${kept.join(' ')}`);
    earlier.push(saidOf(body));
  }
  return out.join('\n');
}

// the writer gives part of a whisper in a line of its own and then the whole whisper, so a line whose every number and name stands in one longer line goes
export function withoutPartRestated(written: string): string {
  const lines = written.split('\n');
  const said = lines.map((l) => (l.startsWith('- ') ? { numbers: numbersOf(l.slice(2)), names: namesOf(l.slice(2)) } : null));
  const gone = new Set<number>();
  said.forEach((s, i) => {
    if (!s || s.numbers.size < 2) return;
    const whole = said.some(
      (o, j) =>
        o !== null &&
        j !== i &&
        !gone.has(j) &&
        o.numbers.size > s.numbers.size &&
        [...s.numbers].every((n) => o.numbers.has(n)) &&
        [...s.names].every((n) => o.names.has(n)),
    );
    if (whole) gone.add(i);
  });
  return lines.filter((_, i) => !gone.has(i)).join('\n');
}

function amountsOf(text: string): Set<string> {
  return new Set(
    (text.match(/\$\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?%/g) ?? [])
      .map((n) => n.replace(/,/g, ''))
      .filter((n) => !/^\$?0(?:\.0+)?%?$/.test(n)),
  );
}

// a whisper split over two lines says its amount twice, which no line by line comparison sees, so an amount in more lines than whispers hold it is caught
export function repeatsAnAmount(written: string, whispers: readonly { text: string; shortText?: string | null }[]): boolean {
  const lines = written.split('\n').filter((l) => l.startsWith('- '));
  const counted = new Map<string, number>();
  for (const line of lines) for (const n of amountsOf(line)) counted.set(n, (counted.get(n) ?? 0) + 1);
  return [...counted].some(([n, inLines]) => {
    const held = whispers.filter((w) => amountsOf(`${w.text} ${w.shortText ?? ''}`).has(n)).length;
    return held > 0 && inLines > held;
  });
}
