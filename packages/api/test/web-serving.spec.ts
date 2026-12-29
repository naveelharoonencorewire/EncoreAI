import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { NotFoundException, StreamableFile } from '@nestjs/common';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { fileFor, WebController } from '../src/web/web.controller';

let root: string;
let secret: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'nudge-web-'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>Nudge</title>');
  writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)');
  // a file next to the bundle, outside it, which is what a traversal is trying to reach
  secret = join(root, '..', 'nudge-web-secret.txt');
  writeFileSync(secret, 'not for serving');
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(secret, { force: true });
});

describe('a request path becomes a file inside the bundle or nothing', () => {
  it('resolves an ordinary asset', () => {
    expect(fileFor(root, '/assets/app.js')).toBe(join(root, 'assets', 'app.js'));
  });

  it('refuses to climb out of the bundle', () => {
    expect(fileFor(root, '/../nudge-web-secret.txt')).toBeNull();
    expect(fileFor(root, '/assets/../../nudge-web-secret.txt')).toBeNull();
  });

  it('refuses a path that only climbs out once it is decoded', () => {
    // %2e%2e%2f is ../ and reaches the file system decoded, so the check has to happen after decoding
    expect(fileFor(root, '/%2e%2e%2fnudge-web-secret.txt')).toBeNull();
  });

  it('refuses a broken encoding and an embedded null rather than guessing', () => {
    expect(fileFor(root, '/%E0%A4%A')).toBeNull();
    expect(fileFor(root, '/index.html%00.js')).toBeNull();
  });

  it('allows the bundle root itself', () => {
    expect(fileFor(root, '/')).toBe(root + sep);
  });
});

describe('the web controller serves the app and declines what is not its business', () => {
  const controller = (): WebController => new WebController();

  it('serves a real asset', () => {
    process.env.NUDGE_WEB_DIR = root;
    const r = controller().serve({ path: '/assets/app.js' });
    expect(r).toBeInstanceOf(StreamableFile);
  });

  it('never answers for the API, so a wrong endpoint is a 404 and not the app shell', () => {
    expect(() => controller().serve({ path: '/api/nope' })).toThrow(NotFoundException);
  });

  it('leaves a missing asset missing rather than returning the shell', () => {
    // answering a request for a script with html hides the fault and breaks in the browser instead
    expect(() => controller().serve({ path: '/assets/gone.js' })).toThrow(NotFoundException);
  });
});
