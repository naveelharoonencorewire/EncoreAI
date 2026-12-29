import { describe, expect, it } from 'vitest';
import { makerSaidAloud, productSubject } from '@nudge/shared';

describe('a brand a rep says out loud reaches the maker', () => {
  it('reads a brand that only appears in the maker site, not in their name', () => {
    // "what is the warranty on a Hoffman enclosure" has to reach the maker, and one page on an unrecognised host is not enough
    const m = makerSaidAloud('what is the warranty on a Hoffman enclosure');
    expect(m?.manufacturer).toBe('nVent');
    expect(m?.domain).toBe('hoffmanonline.com');
  });

  it('reads a maker named in full', () => {
    expect(makerSaidAloud('who else makes what Siemens makes')?.manufacturer).toBe('Siemens');
  });

  it('is not fooled by a word inside another word', () => {
    // a brand token has to stand on its own or "abb" matches "abbreviated" and every question finds a maker
    expect(makerSaidAloud('the abbreviated version please')).toBeNull();
  });

  it('says nothing when no brand was named', () => {
    expect(makerSaidAloud('what matters to a food processing plant')).toBeNull();
    expect(makerSaidAloud('')).toBeNull();
  });

  it('leaves the item code path exactly as it was', () => {
    // the code path is the stronger read and must win, since it carries a catalog number the spoken brand does not
    const p = productSubject('SIEM-A6X30175050');
    expect(p?.manufacturer).toBe('Siemens');
    expect(p?.isCategory).toBe(false);
  });

  it('does not claim a maker for a brand nothing in the shipped map knows', () => {
    expect(makerSaidAloud('what is the warranty on a Widgetron enclosure')).toBeNull();
  });
  it('takes no maker from words said about any product, and knows a maker split or joined', () => {
    expect(makerSaidAloud('can you find this product line from Sola')).toBeNull();
    expect(makerSaidAloud('which power supplies suit a panel')).toBeNull();
    expect(makerSaidAloud('LED lighting for a warehouse')).toBeNull();
    expect(makerSaidAloud('Sola HD power supplies')?.manufacturer).toBe('SolaHD');
    expect(makerSaidAloud('Eaton B Line strut')?.manufacturer).toBe('Eaton B-Line');
    expect(makerSaidAloud('a Federal Signal beacon')?.manufacturer).toBe('Federal Signal');
  });
});
