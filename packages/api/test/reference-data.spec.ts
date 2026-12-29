import { describe, expect, it } from 'vitest';
import { registrableOf } from '../tools/reference-data/distributors';
import { belowFloor, contractPath, FLOOR, host, matchesDisk } from '../tools/reference-data/shared';
import { readFileSync } from 'node:fs';

describe('a website field is read at the level the name is registered at', () => {
  it('takes the plain case', () => {
    expect(registrableOf('https://www.grainger.com/category/x')).toBe('grainger.com');
    expect(registrableOf('kirbyrisk.com')).toBe('kirbyrisk.com');
  });

  it('keeps a provincial or a registry suffix whole', () => {
    // taking the last two labels makes these qc.ca and us.com, which would tier every site under those suffixes
    expect(registrableOf('http://www.dubo.qc.ca')).toBe('dubo.qc.ca');
    expect(registrableOf('http://maxwell.us.com/')).toBe('maxwell.us.com');
    expect(registrableOf('https://www.example.co.uk/x')).toBe('example.co.uk');
  });

  it('cuts a field that carries something after the host', () => {
    // one record reads kirbyrisk.com with a pipe and a word after it, and rejecting the row lost a real distributor
    expect(registrableOf('http://www.kirbyrisk.com|test')).toBe('kirbyrisk.com');
    expect(registrableOf('www.example.com some note')).toBe('example.com');
  });

  it('returns nothing rather than a guess when there is no host in it', () => {
    for (const raw of ['', '   ', 'not a url', 'http://', 'localhost']) {
      expect(registrableOf(raw)).toBeNull();
    }
  });

  it('strips the scheme and the leading www the same way the classifier does', () => {
    expect(host('HTTPS://WWW.Example.COM/path?q=1')).toBe('example.com');
    expect(host('')).toBeNull();
  });

  it('stops the host at the first character no hostname holds, so two addresses run together give the first', () => {
    expect(host('example.com|https://example.com/about')).toBe('example.com');
    expect(host('www.maker.com:8080/x')).toBe('maker.com');
  });
});

describe('a list that comes back too small is refused rather than written', () => {
  it('refuses a query that returned almost nothing', () => {
    // an exporter rerun can empty its own file, and a written empty list looks exactly like a list that shrank
    for (const file of Object.keys(FLOOR)) {
      expect(belowFloor({ file, count: 0, contents: '', summary: '' })).toBe(true);
    }
  });

  it('accepts a list of the size the database actually holds', () => {
    expect(belowFloor({ file: 'distributor-domains.ts', count: 354, contents: '', summary: '' })).toBe(false);
    expect(belowFloor({ file: 'manufacturer-prefixes.ts', count: 39, contents: '', summary: '' })).toBe(false);
    expect(belowFloor({ file: 'seller-domains.ts', count: 5, contents: '', summary: '' })).toBe(false);
  });

  it('holds a floor for every file the tool writes', () => {
    expect(Object.keys(FLOOR).sort()).toEqual(['distributor-domains.ts', 'manufacturer-prefixes.ts', 'seller-domains.ts']);
  });
});

describe('a check run compares the file rather than its line endings', () => {
  it('calls a file unchanged when only the line endings differ', () => {
    // git checks these out with the platform line endings, so a raw comparison says every list changed on every run
    const file = 'distributor-domains.ts';
    const lf = readFileSync(contractPath(file), 'utf8').replace(/\r\n/g, '\n');
    expect(matchesDisk({ file, contents: lf, count: 1, summary: '' })).toBe(true);
    expect(matchesDisk({ file, contents: lf.replace(/\n/g, '\r\n'), count: 1, summary: '' })).toBe(true);
  });

  it('still sees a real difference', () => {
    const file = 'distributor-domains.ts';
    expect(matchesDisk({ file, contents: 'something else', count: 1, summary: '' })).toBe(false);
  });

  it('says nothing is there when the file is missing', () => {
    expect(matchesDisk({ file: 'not-a-file.ts', contents: '', count: 1, summary: '' })).toBe(false);
  });
});
