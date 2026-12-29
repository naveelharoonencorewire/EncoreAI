import { describe, expect, it } from 'vitest';
import { BASIS_HEADING, INDUSTRY_BASIS, splitBasis, splitSources, withBasis } from '@nudge/shared';

// the written form never reaches the screen on the spoken path, so the marker has to be lifted out the way the links already are

describe('the marker survives being carried beside a spoken answer', () => {
  it('comes out of a written form that also carries sources', () => {
    const written = [
      withBasis('Plants of that kind run on drives and sensors.'),
      '',
      'Sources:',
      '- Packaging World: https://www.packworld.com/a',
    ].join('\n');
    expect(splitBasis(written).basis).toBe(INDUSTRY_BASIS);
    expect(splitSources(written).sources).toHaveLength(1);
  });

  it('leaves the body free of the marker, so it is never read out as part of the answer', () => {
    const { body } = splitBasis(withBasis('Plants of that kind run on drives.'));
    expect(body).not.toContain(BASIS_HEADING);
    expect(body).toBe('Plants of that kind run on drives.');
  });

  it('finds nothing on an ordinary grounded answer', () => {
    expect(splitBasis('## ACME\n- Sales this year: $1').basis).toBeNull();
  });
});
