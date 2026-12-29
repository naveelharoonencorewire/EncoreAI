import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readPage } from '../src/common/trade-figures.monitor';

// a cited name that answers with a public address when checked and an inward one when the page is fetched must never have the server read its own network

const { answers } = vi.hoisted(() => ({ answers: [] as string[] }));

// the first lookup is public and every later one inward, which is the rebinding a hostile name server can do between two lookups
vi.mock('node:dns/promises', async (actual) => {
  const real = await actual<typeof import('node:dns/promises')>();
  const lookup = async (host: string) => {
    answers.push(host);
    return [{ address: answers.length === 1 ? '93.184.215.14' : '127.0.0.1', family: 4 }];
  };
  return { ...real, default: { ...real, lookup }, lookup };
});

const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<p>reached the loopback page, 480 V</p>');
});
let port = 0;

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((done) => server.close(() => done())));

describe('a cited name that resolves inward on the second lookup', () => {
  it('is refused at the connection, so the page behind the inward address is never read', async () => {
    // the system resolver answers loopback for any name under localhost, so before the fix the fetch's own lookup reached the server here
    const read = await readPage(`http://rebind.localhost:${port}/`);
    expect(read).toEqual({ failed: 'unreadable' });
    expect(answers.length).toBeGreaterThanOrEqual(2);
  });
});
