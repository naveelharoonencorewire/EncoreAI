import { belowFloor, connect, FLOOR, matchesDisk, onDisk, write } from './shared';
import type { Artefact } from './shared';
import { deriveManufacturers } from './manufacturers';
import { deriveDistributors } from './distributors';
import { deriveSellers } from './sellers';

// regenerates the three lists Nudge ships as source, which is what has to be re-run when it points at a different database

const REVIEW_SHOWN = 25;

function usage(): void {
  console.log('usage: reference-data [--check]');
  console.log('  --check   derive everything and report what would change, writing nothing');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--help')) return usage();
  const check = args.includes('--check');
  const entity = Number(process.env.NUDGE_SQL_ENTITY ?? 0);
  if (!Number.isFinite(entity) || entity <= 0) {
    throw new Error('NUDGE_SQL_ENTITY must be set, since the prefix map is derived from one distributor item codes');
  }

  console.log(`database ${process.env.NUDGE_SQL_DATABASE}, entity ${entity}${check ? ', checking only' : ''}`);
  const pool = await connect();
  let artefacts: Artefact[];
  let review: { prefix: string; manufacturer: string; share: number; matches: number; runnerUp: string | null }[];
  try {
    const mfr = await deriveManufacturers(pool, entity);
    review = mfr.review;
    artefacts = [mfr.artefact, await deriveDistributors(pool), await deriveSellers(pool)];
  } finally {
    await pool.close();
  }

  console.log('');
  for (const a of artefacts) console.log(`  ${a.file.padEnd(26)} ${a.summary}`);

  // a query that returns almost nothing looks exactly like a list that shrank, and only one of those should ever be written
  const thin = artefacts.filter(belowFloor);
  if (thin.length > 0) {
    console.log('');
    for (const a of thin) console.log(`  REFUSED ${a.file}: ${a.count} rows is under the floor of ${FLOOR[a.file]}`);
    throw new Error('nothing was written, since at least one list came back too small to be believable');
  }

  console.log('');
  let changed = 0;
  for (const a of artefacts) {
    const before = onDisk(a.file);
    const same = matchesDisk(a);
    if (!same) changed++;
    const state = same ? 'unchanged' : before === null ? 'new' : `changed, ${lineDelta(before, a.contents)}`;
    console.log(`  ${a.file.padEnd(26)} ${state}`);
    if (!check && !same) write(a);
  }

  if (review.length > 0) {
    console.log('');
    console.log(`${review.length} prefixes did not clear the bar and want an eyeball from someone who knows the brands:`);
    for (const x of review.slice(0, REVIEW_SHOWN)) {
      console.log(
        `  ${x.prefix.padEnd(7)} ${x.manufacturer.slice(0, 32).padEnd(33)} ${String(x.share).padStart(5)}% of ${String(x.matches).padStart(4)}  vs ${x.runnerUp ?? '-'}`,
      );
    }
  }

  console.log('');
  if (changed === 0) console.log('nothing to do, every list already matches the database');
  else if (check) console.log(`${changed} of ${artefacts.length} would change, run without --check to write them`);
  else console.log(`${changed} of ${artefacts.length} written, rebuild shared and run the tests before committing`);
}

function lineDelta(before: string, after: string): string {
  const d = after.split('\n').length - before.split('\n').length;
  return d === 0 ? 'same length' : `${d > 0 ? '+' : ''}${d} lines`;
}

main().then(
  () => process.exit(0),
  (e: Error) => {
    console.error(e.message);
    process.exit(1);
  },
);
