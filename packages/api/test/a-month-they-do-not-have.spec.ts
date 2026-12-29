import { describe, it, expect } from 'vitest';
import { monthNamed, monthOutOfRange } from '@nudge/shared';

// a month past the end of the data is named in the answer, and is never answered as last month without saying so

// the live provider hands this back as a month and a year, and a fixture as a date, so both shapes are pinned
const ASOF = 'June 2025';
const ASOF_ISO = '2025-06-30';

describe('a month the data cannot reach is said out loud', () => {
  it('reads a month and year a rep named', () => {
    expect(monthNamed('What did I sell in May 2026?')).toEqual({ year: 2026, month: 5, said: 'May 2026' });
    expect(monthNamed('May 2026?')).toEqual({ year: 2026, month: 5, said: 'May 2026' });
    expect(monthNamed('how were sales in january 2024')).toEqual({ year: 2024, month: 1, said: 'January 2024' });
  });

  it('reads nothing where no month and year were named', () => {
    for (const said of ['What did I sell last month?', 'how are they doing', 'sales in the last six months', 'May I ask about Acme']) {
      expect(monthNamed(said), said).toBeNull();
    }
  });

  it('knows which named months their data cannot cover', () => {
    expect(monthOutOfRange('What did I sell in May 2026?', ASOF)).toBe('May 2026');
    expect(monthOutOfRange('What did I sell in May 2006?', ASOF)).toBe('May 2006');
  });

  // the month before the data ends is answerable, so nothing is refused that could have been served
  it('says nothing about a month inside the data', () => {
    expect(monthOutOfRange('What did I sell in May 2025?', ASOF)).toBeNull();
    expect(monthOutOfRange('What did I sell in June 2025?', ASOF)).toBeNull();
    expect(monthOutOfRange('What did I sell last month?', ASOF)).toBeNull();
  });

  it('reads the date form a fixture hands it as well', () => {
    expect(monthOutOfRange('What did I sell in May 2026?', ASOF_ISO)).toBe('May 2026');
    expect(monthOutOfRange('What did I sell in May 2025?', ASOF_ISO)).toBeNull();
  });

  it('survives an as-of it cannot read', () => {
    expect(monthOutOfRange('What did I sell in May 2026?', '')).toBeNull();
    expect(monthOutOfRange('What did I sell in May 2026?', 'the latest load')).toBeNull();
  });
});
