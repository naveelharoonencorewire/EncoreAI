import * as sql from 'mssql';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface Artefact {
  file: string;
  contents: string;
  count: number;
  summary: string;
}

export async function connect(): Promise<sql.ConnectionPool> {
  const server = process.env.NUDGE_SQL_SERVER ?? '';
  const database = process.env.NUDGE_SQL_DATABASE ?? '';
  if (!server || !database) throw new Error('NUDGE_SQL_SERVER and NUDGE_SQL_DATABASE must be set');
  return new sql.ConnectionPool({
    server,
    database,
    user: process.env.NUDGE_SQL_USER ?? '',
    password: process.env.NUDGE_SQL_PASSWORD ?? '',
    options: { trustServerCertificate: true, encrypt: false },
    requestTimeout: 900000,
  }).connect();
}

export function contractPath(file: string): string {
  return resolve(__dirname, '..', '..', '..', 'shared', 'src', 'contracts', file);
}

export function host(url: unknown): string | null {
  // a hostname is letters, digits, dots and hyphens, so a field holding two addresses run together stops at the first
  const m = /^(?:https?:\/\/)?([a-z0-9.-]+)/i.exec(String(url ?? '').trim());
  return m ? m[1].replace(/^www\./i, '').toLowerCase() : null;
}

// the least a step may derive before it is treated as a failed query
export const FLOOR: Record<string, number> = {
  'manufacturer-prefixes.ts': 20,
  'distributor-domains.ts': 100,
  'seller-domains.ts': 1,
};

export function belowFloor(a: Artefact): boolean {
  return a.count < (FLOOR[a.file] ?? 1);
}

// git checks these out with the line endings the platform wants, so a comparison on the raw bytes reports a change on every run
function normalise(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function onDisk(file: string): string | null {
  try {
    return readFileSync(contractPath(file), 'utf8');
  } catch {
    return null;
  }
}

export function matchesDisk(a: Artefact): boolean {
  const before = onDisk(a.file);
  return before !== null && normalise(before) === normalise(a.contents);
}

export function write(a: Artefact): void {
  writeFileSync(contractPath(a.file), a.contents, 'utf8');
}
