import type { JSX } from 'react';
import { DataTable } from './data-table';

// the framing travels inside the written answer so replayed history keeps it, and splits back out on the first bold line as the api builds it

export interface SplitAnswer {
  facts: string;
  framing: string[];
}

export function splitFraming(text: string): SplitAnswer {
  if (typeof text !== 'string') return { facts: '', framing: [] };
  const rows = text.split('\n');
  const at = rows.findIndex((r) => r.startsWith('**'));
  if (at < 0) return { facts: text, framing: [] };
  return { facts: rows.slice(0, at).join('\n').trimEnd(), framing: rows.slice(at).filter((r) => r.length > 0) };
}

function cellsOf(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function FactsBlock({ text, preferenceOwner = 'device' }: { text: string; preferenceOwner?: string }): JSX.Element | null {
  const rows = text.split('\n').filter((r) => r.trim().length > 0);
  if (rows.length === 0) return null;
  const out: JSX.Element[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.trim().startsWith('|')) {
      const block: string[] = [];
      while (i < rows.length && rows[i].trim().startsWith('|')) block.push(rows[i++]);
      i--;
      const [head, ...body] = block.filter((r) => !/^\|?\s*:?-{3,}/.test(r.trim()));
      out.push(
        <DataTable
          key={i}
          label="Answer data"
          preferenceKey={`${preferenceOwner}:answer:${cellsOf(head ?? '').join('|')}`}
          columns={cellsOf(head ?? '').map((label, j) => ({ id: `c${j}`, label, width: j === 0 ? 220 : 170 }))}
          rows={body.map((r, k) => ({ id: String(k), cells: Object.fromEntries(cellsOf(r).map((cell, j) => [`c${j}`, cell])) }))}
        />,
      );
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(row);
    if (heading)
      out.push(
        <h3 className="facts-title" key={i}>
          {heading[1]}
        </h3>,
      );
    else {
      const bullet = /^\s*[-*]\s+(.*)$/.exec(row);
      out.push(
        bullet ? (
          <div className="fact" key={i}>
            {bullet[1]}
          </div>
        ) : (
          <div className="fact-line" key={i}>
            {row}
          </div>
        ),
      );
    }
  }
  return <div className="facts">{out}</div>;
}

export function FramingBlock({ lines }: { lines: string[] }): JSX.Element | null {
  if (lines.length === 0) return null;
  return (
    <div className="framing">
      {lines.map((line, i) => {
        if (line.startsWith('- '))
          return (
            <div className="ask" key={i}>
              {line.slice(2)}
            </div>
          );
        const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(line);
        if (!m) return <div key={i}>{line}</div>;
        const [, label, rest] = m;
        return (
          <div className="framing-row" key={i}>
            <span className="framing-label">{label}</span>
            {rest && <span className="framing-text"> {rest}</span>}
          </div>
        );
      })}
    </div>
  );
}
