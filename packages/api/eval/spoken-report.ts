import { readFileSync } from 'node:fs';
import { UNCHECKED } from '../src/realtime/spoken-check';

interface Line {
  at?: string;
  sessionId?: string;
  text?: string;
  figureCheck?: { ok: boolean; unsupported?: string[]; carried?: string[] };
}

const file = process.env.NUDGE_TRANSCRIPT_LOG ?? './logs/transcript.jsonl';

let raw: string;
try {
  raw = readFileSync(file, 'utf8');
} catch {
  console.error(`No transcript log at ${file}. Run a voice session first, or set NUDGE_TRANSCRIPT_LOG.`);
  process.exit(1);
}

const checked: Line[] = [];
for (const line of raw.split('\n')) {
  if (!line.trim()) continue;
  try {
    const entry = JSON.parse(line) as Line;
    if (entry.figureCheck) checked.push(entry);
  } catch {
    // a partial last line is normal while a session is running
  }
}

if (checked.length === 0) {
  console.log('No checked spoken lines yet.');
  console.log('Lines are checked only on the voice path, when the realtime model speaks');
  console.log('after a tool call has served figures.');
  process.exit(0);
}

const bad = checked.filter((l) => !l.figureCheck!.ok);
const invented = checked.filter((l) => (l.figureCheck!.unsupported?.length ?? 0) > 0);
const carried = checked.filter((l) => (l.figureCheck!.carried?.length ?? 0) > 0);
const sessions = new Set(checked.map((l) => l.sessionId)).size;
const pct = (n: number): string => `${((n / checked.length) * 100).toFixed(1)}%`;

console.log(`\nSpoken figure check - ${file}`);
console.log(`  lines checked        ${checked.length} across ${sessions} session(s)`);
console.log(`  clean                ${checked.length - bad.length} (${pct(checked.length - bad.length)})`);
console.log(`  with a bad figure    ${bad.length} (${pct(bad.length)})`);
console.log(`    invented           ${invented.length}`);
console.log(`    carried over       ${carried.length}`);

if (bad.length > 0) {
  console.log('\nWorst offenders:');
  for (const l of bad.slice(-10)) {
    const f = l.figureCheck!;
    const parts = [
      f.unsupported?.length ? `invented ${f.unsupported.join(', ')}` : '',
      f.carried?.length ? `carried ${f.carried.join(', ')}` : '',
    ].filter(Boolean);
    console.log(`  [${l.at ?? '?'}] ${parts.join('; ')}`);
    console.log(`      "${(l.text ?? '').slice(0, 140)}"`);
  }
}

console.log(`\nNot covered by this check: ${UNCHECKED}.`);
console.log('A clean run is evidence, not proof.\n');
