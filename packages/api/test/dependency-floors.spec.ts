import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// the request parser runs before any guard, so an advisory in it reaches a caller who never signed in
const FLOORS: Record<string, string> = {
  'body-parser': '2.4.0',
  'proxy-addr': '2.0.8',
  qs: '6.16.1',
  multer: '2.5.0',
};

const express = dirname(require.resolve('express/package.json', { paths: [dirname(require.resolve('@nestjs/platform-express'))] }));
const platform = dirname(require.resolve('@nestjs/platform-express'));

function installed(name: string): string {
  const from = name === 'multer' ? platform : express;
  return (JSON.parse(readFileSync(require.resolve(`${name}/package.json`, { paths: [from] }), 'utf8')) as { version: string }).version;
}

const atLeast = (version: string, floor: string): boolean => {
  const [a, b] = [version, floor].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

describe('the packages that parse a request before sign-in', () => {
  it.each(Object.entries(FLOORS))('%s is at or above the release that fixed its advisory', (name, floor) => {
    const version = installed(name);
    expect(atLeast(version, floor), `${name} ${version} is below ${floor}`).toBe(true);
  });
});

describe('the Node the image runs on', () => {
  const root = (f: string): string => readFileSync(join(__dirname, '../../..', f), 'utf8');

  it('asks for Node 22.23.4 or later', () => {
    const engines = (JSON.parse(root('package.json')) as { engines: { node: string } }).engines.node;
    expect(atLeast(engines.replace(/^>=/, ''), '22.23.4'), engines).toBe(true);
  });

  // the Dockerfile's node:22-slim floats, and without --pull docker reuses the copy it fetched first
  it.each(['docs/deploying.md', 'scripts/nudge-deploy'])('every docker build in %s pulls the base image', (file) => {
    const builds = root(file).match(/docker build[^\n]*/g) ?? [];
    expect(builds.length).toBeGreaterThan(0);
    for (const build of builds) expect(build).toContain('--pull');
  });
});
