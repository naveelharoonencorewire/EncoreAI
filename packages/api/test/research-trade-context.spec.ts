import { describe, expect, it } from 'vitest';
import { searchPrompt } from '../src/research/web-search';

describe('a product search says which trade the product is in', () => {
  it('names the trade on a specification search', () => {
    // "VIVE system" alone reaches HTC's virtual reality site, and that host carries no weight here so nothing clears
    const p = searchPrompt('VIVE system', 'technical', null, null);
    expect(p.toLowerCase()).toContain('electrical');
  });

  it('names the trade on a supply search too', () => {
    expect(searchPrompt('VIVE system', 'availability', null, null).toLowerCase()).toContain('electrical');
  });

  it('leaves the trade out once the maker is known, since that settles it better', () => {
    const p = searchPrompt('VIVE system', 'technical', null, 'Lutron');
    expect(p).toContain('Lutron');
    expect(p.toLowerCase()).not.toContain('electrical');
  });

  it('does not put it on a question about a company rather than a product', () => {
    // a rep's account can be a sausage maker or a boat builder, and telling the search it is electrical would be wrong
    expect(searchPrompt('JOHNSONVILLE SAUSAGE LLC', 'background', null, null).toLowerCase()).not.toContain('electrical');
    expect(searchPrompt('MERCURY MARINE', 'people', null, null).toLowerCase()).not.toContain('electrical');
  });
});
