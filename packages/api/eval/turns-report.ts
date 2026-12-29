import { readFileSync } from 'node:fs';
import { tallyTurns } from '../src/common/turn-tally';
import type { TurnCounts } from '../src/common/turn-tally';

const file = process.env.NUDGE_DIAGNOSTICS_LOG || './logs/voice-diagnostics.jsonl';

let raw: string;
try {
  raw = readFileSync(file, 'utf8');
} catch {
  console.error(`No diagnostics log at ${file}. Set NUDGE_DIAGNOSTICS_LOG to point at one.`);
  process.exit(1);
}

const lines: TurnCounts[] = [];
for (const line of raw.split('\n')) {
  if (!line.trim()) continue;
  try {
    const d = JSON.parse(line) as { scope?: string; at?: string; sessionId?: string; data?: Partial<TurnCounts> };
    if (d.scope !== 'turn' || !d.data || !d.at || !d.sessionId) continue;
    lines.push({
      at: d.at,
      sessionId: d.sessionId,
      heard: d.data.heard === true,
      toolCalls: d.data.toolCalls ?? 0,
      spoke: d.data.spoke === true,
    });
  } catch {
    // a partial last line is normal while a session is running
  }
}

if (lines.length === 0) {
  console.log('No turn lines yet. They are written for every spoken turn the browser reports.');
  process.exit(0);
}

const t = tallyTurns(lines);
const sessions = new Set(lines.map((l) => l.sessionId)).size;
console.log(`${lines.length} turns across ${sessions} sessions, from ${lines[0].at} to ${lines[lines.length - 1].at}`);
console.log(`requests a tool served: ${t.toolTurns}, with ${t.toolAnswers} spoken answers to them`);
console.log(`requests answered or asked back with no tool: ${t.withoutTool}`);
console.log(`share with no tool: ${t.rate === null ? 'none yet' : `${(t.rate * 100).toFixed(1)}%`}`);
